import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "@heymoss/shared";
import { startAuthenticatedSidecar } from "./index.js";
import { createTestHarness } from "./testUtils.js";

const { cleanups, startMockServer, drainCleanups } = createTestHarness();
afterEach(drainCleanups);

describe("@heymoss/agent-core :: live steering, HUD presentation & silent mode", () => {
  it("preempts remaining actions in a batch on mid-flight voice steering and re-plans with new direction", async () => {
    const token = "d".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const executedBridgeActions: string[] = [];
    const mockBridge = await startMockServer(async (req, res) => {
      if (req.headers["authorization"] !== `Bearer ${token}`) {
        res.writeHead(401).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        action: string;
      };
      executedBridgeActions.push(payload.action);

      // While step 1 (launch_app) executes, inject live voice steering before step 2 (hotkey)
      if (payload.action === "launch_app") {
        const steerRes = await fetch(
          `http://${sidecar.host}:${sidecar.port}/v1/agent/steer`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              disposition: "steer",
              turn: {
                turnId: "steer-voice-1",
                inputChannel: "voice",
                text: "不要 Safari，改成打开备忘录",
                attachments: [],
                timestamp: Date.now(),
              },
            }),
          },
        );
        expect(steerRes.status).toBe(200);
        const steerJson = (await steerRes.json()) as {
          accepted: boolean;
          appliedMode: string;
        };
        expect(steerJson.accepted).toBe(true);
        expect(steerJson.appliedMode).toBe("steered_loop");
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: `Executed ${payload.action}` }));
    });

    const seenPrompts: string[] = [];
    let callIdx = 0;
    const mockLlm = await startMockServer(async (req, res) => {
      callIdx += 1;
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      seenPrompts.push(Buffer.concat(chunks).toString("utf-8"));

      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (callIdx === 1) {
        const batch = `<heymoss_actions>${JSON.stringify([
          { tool: "desktop.launch_app", params: { appName: "Safari" } },
          { tool: "desktop.hotkey", params: { modifiers: ["cmd"], key: "l" } },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: batch } }] })}\n\n`);
      } else {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "收到插话，已改道处理备忘录！" } }] })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const runRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/agent/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-steer-live-1",
          inputChannel: "voice",
          text: "帮我打开 Safari 并聚焦地址栏",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-steer",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const body = await runRes.text();
    // Crucial: hotkey must be preempted and never executed after mid-flight steer arrived
    expect(executedBridgeActions).toEqual(["launch_app"]);
    expect(body).toContain('"type":"steered"');
    expect(body).toContain("不要 Safari，改成打开备忘录");
    expect(seenPrompts[1]).toContain("URGENT mid-flight user voice/text redirection");
    expect(body).toContain("收到插话，已改道处理备忘录！");
  });

  it("immediately aborts a suspended approval run on voice abort steer without error events", async () => {
    const token = "e".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const mockBridge = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: "clicked" }));
    });

    const mockLlm = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const plan = `<heymoss_actions>${JSON.stringify([
        { tool: "desktop.click", params: { nx: 0.5, ny: 0.5 } },
      ])}</heymoss_actions>`;
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "always_ask";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const runRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/agent/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-abort-live-1",
          inputChannel: "voice",
          text: "帮我点击屏幕正中",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-abort",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const reader = runRes.body!.getReader();
    const decoder = new TextDecoder();
    let streamed = "";
    let sentAbort = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      streamed += decoder.decode(value, { stream: true });
      if (!sentAbort && streamed.includes('"type":"approval_required"')) {
        sentAbort = true;
        const steerRes = await fetch(
          `http://${sidecar.host}:${sidecar.port}/v1/agent/steer`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              disposition: "abort",
              turn: {
                turnId: "steer-abort-1",
                inputChannel: "voice",
                text: "停下",
                attachments: [],
                timestamp: Date.now(),
              },
            }),
          },
        );
        const steerJson = (await steerRes.json()) as {
          accepted: boolean;
          appliedMode: string;
        };
        expect(steerJson.accepted).toBe(true);
        expect(steerJson.appliedMode).toBe("aborted_active");
      }
    }

    expect(sentAbort).toBe(true);
    expect(streamed).toContain('"type":"done"');
    expect(streamed).not.toContain('"type":"error"');
    expect(streamed).toContain("已按你的指令中止");
  });

  it("never leaks intermediate English planning monologue into HUD deltas or TTS across tool turns", async () => {
    const token = "h".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const mockBridge = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: "Typed text into active window." }));
    });

    let turn = 0;
    const mockLlm = await startMockServer((_req, res) => {
      turn += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (turn === 1) {
        // Model emits English planning monologue in `content` AND a tool_call in the same turn
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content:
                    "The user wants to type text into the input box of the currently active app Antigravity.",
                },
              },
            ],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_type_1",
                      type: "function",
                      function: { name: "desktop_type", arguments: '{"text":"测试"}' },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
      } else {
        // Final summary turn with leading leaked English monologue paragraph + concise Chinese summary
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content:
                    "The user wants to type text into Antigravity. It succeeded.\n\n已在 Antigravity 输入框中输入了“测试”。",
                },
              },
            ],
          })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-no-thought-leak-1",
          inputChannel: "voice",
          text: "在我当前反重力这个App里面给我输入框里面输入一段文字",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-main",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const sse = await res.text();
    expect(sse).not.toContain("The user wants to type text");
    expect(sse).toContain("已在 Antigravity 输入框中输入了“测试”。");
  });

  it("fast-finishes right after hud_present without extra LLM round-trip and enforces editorial readability for long news summaries", async () => {
    const token = "9".repeat(64);
    let llmCalls = 0;

    const mockLlm = await startMockServer((_req, res) => {
      llmCalls += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const newsSummary =
        "### 今日百度热门新闻速览\n- 1. 人工智能桌面助手迎来全面升级\n- 2. 春季科技大会发布多款新品\n- 3. 全球气候峰会达成阶段性共识";
      const toolChunk = {
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_hud_fast_1",
                  type: "function",
                  function: {
                    name: "hud_present",
                    arguments: JSON.stringify({
                      style: "canvas_text",
                      position: "top_right",
                      content: newsSummary,
                      durationMs: 1500,
                    }),
                  },
                },
              ],
            },
          },
        ],
      };
      res.write(`data: ${JSON.stringify(toolChunk)}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-hud-fast-finish",
          inputChannel: "text",
          text: "总结一下百度今日热门新闻",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-fast-test",
      }),
    });
    expect(res.status).toBe(200);
    const sse = await res.text();
    // Must complete in exactly 1 LLM round-trip instead of burning a second 5-10s tail call
    expect(llmCalls).toBe(1);
    expect(sse).toContain('"type":"stage_present"');
    // Multi-line summary must auto-upgrade from canvas_text to high-contrast editorial
    expect(sse).toContain('"style":"editorial"');
    expect(sse).toContain("今日百度热门新闻速览");
    const durMatch = sse.match(/"durationMs":(\d+)/);
    expect(Number(durMatch?.[1] ?? 0)).toBeGreaterThanOrEqual(12_000);
  });

  it("propagates autonomous surfaceOpacity and alwaysOnTop controls from hud_present", async () => {
    const token = "g".repeat(64);
    const mockLlm = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_hud_opacity",
                    type: "function",
                    function: {
                      name: "hud_present",
                      arguments: JSON.stringify({
                        style: "canvas_text",
                        surfaceOpacity: 0,
                        alwaysOnTop: false,
                        position: "center",
                        content: "纯透明悬浮展示\n\n不遮挡也不强制置顶。",
                        durationMs: 9000,
                      }),
                    },
                  },
                ],
              },
            },
          ],
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-hud-opacity",
          inputChannel: "text",
          text: "透明展示一段参考文字，不要置顶",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-opacity-test",
      }),
    });
    expect(res.status).toBe(200);
    const sse = await res.text();
    expect(sse).toContain('"style":"canvas_text"');
    expect(sse).toContain('"surfaceOpacity":0');
    expect(sse).toContain('"alwaysOnTop":false');
  });

  it("emits silentAck without stage_present popup for pure actions in action_silent verbosity and flags one-shot forceSpeak", async () => {
    const token = "silent-ack-token-0123456789abcdef0123456789abcdef";
    const mockBridge = await startMockServer(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: "Opened URL" }));
    });
    let step = 0;
    const mockLlm = await startMockServer((_req, res) => {
      step += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (step === 1) {
        const plan = `<heymoss_actions>${JSON.stringify([
          { tool: "desktop.open_url", params: { url: "https://www.baidu.com" } },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      } else {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "✓ 已打开百度" } }] })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.replyVerbosity = "action_silent";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const silentRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-action-silent",
          inputChannel: "text",
          text: "打开谷歌浏览器访问百度",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-silent-test",
        hostBridgeUrl: mockBridge.url,
      }),
    });
    expect(silentRes.status).toBe(200);
    const silentEvents = (await silentRes.text())
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5).trim()) as Record<string, unknown>);
    expect(silentEvents.some((e) => e["type"] === "stage_present")).toBe(false);
    expect(
      silentEvents.some((e) => e["type"] === "done" && e["silentAck"] === true),
    ).toBe(true);

    // One-shot voice request must set route.forceSpeak=true even under default silent_hud
    const speakRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-oneshot-speak",
          inputChannel: "text",
          text: "用语音告诉我今天天气",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-silent-test",
        hostBridgeUrl: mockBridge.url,
      }),
    });
    expect(speakRes.status).toBe(200);
    const speakEvents = (await speakRes.text())
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5).trim()) as Record<string, unknown>);
    const routeEvt = speakEvents.find((e) => e["type"] === "route");
    expect(routeEvt?.["forceSpeak"]).toBe(true);
  });
});
