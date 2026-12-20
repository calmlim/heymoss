import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "@heymoss/shared";
import { parsePlannedActions, startAuthenticatedSidecar } from "./index.js";
import { createTestHarness } from "./testUtils.js";

const { cleanups, startMockServer, drainCleanups } = createTestHarness();
afterEach(drainCleanups);

describe("@heymoss/agent-core :: autonomous loop & tool execution", () => {
  it("executes multi-step AutonomousAgentLoop with guarded tool calls and loop breaker", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "heymoss-loop-test-"));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    await fs.writeFile(path.join(tmpDir, "quarterly.txt"), "Q4 Revenue +42%", "utf-8");

    let callCount = 0;
    const mockLlm = await startMockServer((_req, res) => {
      callCount += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (callCount === 1) {
        const plan = `<heymoss_actions>${JSON.stringify([
          { tool: "fs.list_dir", params: { path: tmpDir } },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      } else {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "已检查目录，发现文件 quarterly.txt。" } }],
          })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const token = "e".repeat(64);
    const sidecar = await startAuthenticatedSidecar({
      sessionToken: token,
      skillStoragePath: path.join(tmpDir, "skills.json"),
    });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const runRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/agent/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-auto-1",
          inputChannel: "text",
          text: `帮我列出 ${tmpDir} 里有什么文件`,
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-loop-test",
      }),
    });

    expect(runRes.status).toBe(200);
    const bodyText = await runRes.text();
    expect(bodyText).toContain('"type":"tool_call"');
    expect(bodyText).toContain('"toolName":"fs.list_dir"');
    expect(bodyText).toContain('"type":"tool_result"');
    expect(bodyText).toContain("quarterly.txt");
    expect(bodyText).toContain("已检查目录，发现文件 quarterly.txt。");
    expect(callCount).toBe(2);
  });

  it("falls back cleanly to text + desktop context when model rejects auto screen_frame image", async () => {
    let attempts = 0;
    const seenSystems: string[] = [];
    const mockLlm = await startMockServer(async (req, res) => {
      attempts += 1;
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      const sysMsg = parsed.messages.find((m) => m.role === "system");
      if (typeof sysMsg?.content === "string") {
        seenSystems.push(sysMsg.content);
      }
      const userMsg = parsed.messages.find((m) => m.role === "user");
      const hasImage = Array.isArray(userMsg?.content);
      if (hasImage) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: "image_url is not supported by this text-only model" },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "你当前在操作 Google Chrome 窗口。" } }] })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const token = "f".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const chatRes = await fetch(
      `http://${sidecar.host}:${sidecar.port}/v1/chat/stream`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          turn: {
            turnId: "turn-screen-fallback-1",
            inputChannel: "text",
            text: "你能看到我当前操作的窗口是什么么？",
            attachments: [
              {
                id: "screen-1",
                mimeType: "image/jpeg",
                base64Data: "AAAA",
                width: 1280,
                height: 720,
                source: "screen_frame",
              },
            ],
            timestamp: Date.now(),
          },
          config: cfg,
          apiKey: "sk-fallback-test",
          desktopContext: {
            platform: "macos",
            capturedAt: Date.now(),
            privacyLocked: false,
            activeWindow: {
              appName: "Google Chrome",
              appId: "com.google.Chrome",
              windowTitle: "GitHub - HeyMoss",
            },
            visibleWindows: [
              {
                appName: "Google Chrome",
                appId: "com.google.Chrome",
                windowTitle: "GitHub - HeyMoss",
              },
            ],
            permissions: {
              microphone: true,
              screenRecording: true,
              accessibility: false,
            },
            screenCaptureAttached: true,
          },
        }),
      },
    );

    expect(chatRes.status).toBe(200);
    const sseBody = await chatRes.text();
    expect(attempts).toBe(2);
    expect(sseBody).toContain("你当前在操作 Google Chrome 窗口。");
    expect(seenSystems[0]).toContain("GitHub - HeyMoss");
    expect(seenSystems[1]).toContain("screen_capture_attached: false");
  });

  it("auto-escalates native desktop GUI intent via loopback host bridge with yellow approval gate", async () => {
    const token = "d".repeat(64);
    const bridgeCalls: Array<{ action: string; nx?: number; ny?: number }> = [];

    const mockBridge = await startMockServer(async (req, res) => {
      if (req.headers["authorization"] !== `Bearer ${token}`) {
        res.writeHead(401).end(JSON.stringify({ ok: false, output: "unauth" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        action: string;
        nx?: number;
        ny?: number;
      };
      bridgeCalls.push(payload);
      res.writeHead(200, { "Content-Type": "application/json" });
      if (payload.action === "inspect_ui") {
        res.end(
          JSON.stringify({
            ok: true,
            output: 'Target App: Notes (Nodes: 1)\n[1] AXButton "New Note" (0.250, 0.120)',
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          ok: true,
          output: `Clicked (${payload.nx}, ${payload.ny})`,
        }),
      );
    });

    let llmStep = 0;
    const mockLlm = await startMockServer((_req, res) => {
      llmStep += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (llmStep === 1) {
        const plan = `<heymoss_actions>${JSON.stringify([
          { tool: "desktop.inspect_ui", params: { appName: "Notes" } },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      } else if (llmStep === 2) {
        const plan = `<heymoss_actions>${JSON.stringify([
          {
            tool: "desktop.click",
            params: { nx: 0.25, ny: 0.12, targetApp: "Notes" },
          },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      } else {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "已在备忘录中点击「新建」按钮。" } }],
          })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const chatRes = await fetch(
      `http://${sidecar.host}:${sidecar.port}/v1/chat/stream`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          turn: {
            turnId: "turn-desktop-gui-1",
            inputChannel: "text",
            text: "帮我点一下备忘录里的新建按钮",
            attachments: [],
            timestamp: Date.now(),
          },
          config: cfg,
          apiKey: "sk-gui-test",
          hostBridgeUrl: mockBridge.url,
        }),
      },
    );

    expect(chatRes.status).toBe(200);
    const reader = chatRes.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const events: Array<Record<string, unknown>> = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line.startsWith("data:")) {
          const evt = JSON.parse(line.slice(5).trim()) as Record<string, unknown>;
          events.push(evt);
          if (evt["type"] === "approval_required") {
            expect(evt["toolName"]).toBe("desktop.click");
            await fetch(
              `http://${sidecar.host}:${sidecar.port}/v1/approvals/resolve`,
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  actionId: evt["actionId"],
                  approved: true,
                }),
              },
            );
          }
        }
        nl = buf.indexOf("\n");
      }
    }

    expect(bridgeCalls.map((c) => c.action)).toEqual(["inspect_ui", "click"]);
    expect(bridgeCalls[1]?.nx).toBe(0.25);
    expect(events.some((e) => e["type"] === "approval_required")).toBe(true);
    const finalReply = events
      .filter((e) => e["type"] === "delta")
      .map((e) => String(e["text"]))
      .join("");
    expect(finalReply).toContain("已在备忘录中点击「新建」按钮。");
  });

  it("parses DeepSeek native DSML tool calls (wrapped params & flat params) and <tool_call> blocks", () => {
    const deepseekWrapped = `
<｜｜DSML｜｜ calls>
<｜｜DSML｜｜ invoke name="desktop.launch_app">
<｜｜DSML｜｜ parameter name="params" string="false">{"appName": "Notes"}</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
<｜DSML｜invoke name="desktop.hotkey">
<｜DSML｜parameter name="modifiers" string="false">["cmd"]</｜DSML｜parameter>
<｜DSML｜parameter name="key" string="true">n</｜DSML｜parameter>
<｜DSML｜parameter name="targetApp" string="true">Notes</｜DSML｜parameter>
</｜DSML｜invoke>
</｜｜DSML｜｜ calls>
`;
    expect(parsePlannedActions(deepseekWrapped)).toEqual([
      { tool: "desktop.launch_app", params: { appName: "Notes" } },
      {
        tool: "desktop.hotkey",
        params: { modifiers: ["cmd"], key: "n", targetApp: "Notes" },
      },
    ]);

    const xmlCall = `<tool_call>{"name":"desktop.click","arguments":{"nx":0.5,"ny":0.4}}</tool_call>`;
    expect(parsePlannedActions(xmlCall)).toEqual([
      { tool: "desktop.click", params: { nx: 0.5, ny: 0.4 } },
    ]);
  });

  it("auto-allows routine mutating clicks when actionApprovalPolicy is auto_allow while still hard-blocking red-line commands", async () => {
    const token = "b".repeat(64);
    const bridgeActions: string[] = [];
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
      bridgeActions.push(payload.action);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: `Ran ${payload.action}` }));
    });

    let step = 0;
    const mockLlm = await startMockServer((_req, res) => {
      step += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (step === 1) {
        const plan = `<heymoss_actions>${JSON.stringify([
          { tool: "desktop.click", params: { nx: 0.5, ny: 0.5 } },
          { tool: "shell.exec", params: { program: "rm", args: ["-rf", "/"] } },
        ])}</heymoss_actions>`;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: plan } }] })}\n\n`);
      } else {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "点击已自动执行，危险删除已被红灯拦截。" } }] })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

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
          turnId: "turn-auto-allow-1",
          inputChannel: "text",
          text: "帮我点击中心并测试安全边界",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-auto-allow",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const body = await runRes.text();
    expect(bridgeActions).toEqual(["click"]);
    expect(body).not.toContain('"type":"approval_required"');
    expect(body).toContain("Blocked high-risk shell command");
    expect(body).toContain("点击已自动执行，危险删除已被红灯拦截。");
  });

  it("executes native OpenAI/DeepSeek streaming tool_calls end-to-end and passes role=tool results", async () => {
    const token = "f".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const bridgeCalls: Array<{ action: string; appName?: string; key?: string; text?: string }> = [];
    const mockBridge = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        action: string;
        appName?: string;
        key?: string;
        text?: string;
      };
      bridgeCalls.push(payload);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: `OK:${payload.action}` }));
    });

    const receivedLlmBodies: Array<Record<string, unknown>> = [];
    let turnNum = 0;
    const mockLlm = await startMockServer(async (req, res) => {
      turnNum += 1;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      receivedLlmBodies.push(
        JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>,
      );

      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (turnNum === 1) {
        // Stream fragmented native tool_calls across multiple SSE frames (DeepSeek / OpenAI format)
        const frames = [
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "call_1", type: "function", function: { name: "desktop_launch_app", arguments: '{"app' } },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, function: { arguments: 'Name":"Reminders"}' } },
                    { index: 1, id: "call_2", type: "function", function: { name: "desktop_hotkey", arguments: '{"modifiers":["cmd"],"key":"n"}' } },
                    { index: 2, id: "call_3", type: "function", function: { name: "desktop_type", arguments: '{"text":"明天十点缴费"}' } },
                  ],
                },
              },
            ],
          },
        ];
        for (const f of frames) {
          res.write(`data: ${JSON.stringify(f)}\n\n`);
        }
      } else {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "已为你打开提醒事项并新增：明天十点缴费。" } }] })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const chatRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-native-fc-1",
          inputChannel: "text",
          text: "帮我增加提醒事项：明天十点缴费",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-deepseek-test",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const body = await chatRes.text();
    expect(receivedLlmBodies).toHaveLength(2);
    // Verify native tools schema was sent on turn 1
    const firstTools = receivedLlmBodies[0]?.["tools"] as Array<{ function?: { name?: string } }>;
    expect(Array.isArray(firstTools)).toBe(true);
    expect(firstTools.some((t) => t.function?.name === "desktop_launch_app")).toBe(true);
    expect(firstTools.some((t) => t.function?.name === "desktop_screenshot")).toBe(true);

    // Verify real host bridge actions executed in exact order
    expect(bridgeCalls).toEqual([
      { action: "launch_app", appName: "Reminders" },
      { action: "hotkey", modifiers: ["cmd"], key: "n" },
      { action: "type", text: "明天十点缴费" },
    ]);

    // Verify turn 2 included standard assistant.tool_calls + role="tool" messages
    const secondMsgs = receivedLlmBodies[1]?.["messages"] as Array<{ role: string; tool_call_id?: string }>;
    expect(secondMsgs.some((m) => m.role === "tool" && m.tool_call_id === "call_1")).toBe(true);
    expect(secondMsgs.some((m) => m.role === "tool" && m.tool_call_id === "call_3")).toBe(true);
    expect(body).toContain("已为你打开提醒事项并新增：明天十点缴费。");
  });

  it("self-heals direct XML tool tags like <desktop.launch_app> with drifted parameter names", () => {
    const raw = `<desktop.launch_app>\n{"name":"Notes","activate":true}\n</desktop.launch_app>`;
    const parsed = parsePlannedActions(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual({
      tool: "desktop.launch_app",
      params: { name: "Notes", activate: true, appName: "Notes" },
    });
  });

  it("wires desktop_screenshot vision feedback with 1-step image retention and DecisionPlane routing", async () => {
    const token = "g".repeat(64);
    let dpHits = 0;
    const mockDp = await startMockServer((_req, res) => {
      dpHits += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          decisions: [
            { id: "route_target", winner: "host_native", confidence: 0.94 },
            { id: "needs_screen", winner: true, confidence: 0.9 },
            { id: "needs_frontier", winner: false, confidence: 0.8 },
          ],
        }),
      );
    });

    const sidecar = await startAuthenticatedSidecar({
      sessionToken: token,
      decisionPlaneBaseUrl: mockDp.url,
    });
    cleanups.push(sidecar.close);

    const mockBridge = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as { action: string };
      if (payload.action === "screenshot") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            output: "Captured compressed active screen (1024x640, image/jpeg).",
            imageBase64: "RkFLRV9KUEVHX0ZSQU1F",
            imageMimeType: "image/jpeg",
            width: 1024,
            height: 640,
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: `OK:${payload.action}` }));
    });

    const llmTurnBodies: Array<string> = [];
    let step = 0;
    const mockLlm = await startMockServer(async (req, res) => {
      step += 1;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      llmTurnBodies.push(Buffer.concat(chunks).toString("utf-8"));

      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (step === 1) {
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "shot_1", type: "function", function: { name: "desktop_screenshot", arguments: "{}" } },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
      } else if (step === 2) {
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: "click_1", type: "function", function: { name: "desktop_click", arguments: '{"nx":0.5,"ny":0.5}' } },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
      } else {
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "看屏并点击完成。" } }] })}\n\n`,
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
          turnId: "turn-dp-vision-1",
          inputChannel: "text",
          text: "帮我看下当前这个界面并点一下中间确认",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-main",
        decisionPlaneApiKey: "AIza-fake-dp-key",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const sse = await res.text();
    expect(dpHits).toBe(1);
    expect(sse).toContain('"target":"host_native"');
    expect(sse).toContain("Routed dynamically by DecisionPlane");
    // Step 2 receives the screenshot; Step 3 strips old screenshot (Token Redline #9)
    expect(llmTurnBodies[1]).toContain("RkFLRV9KUEVHX0ZSQU1F");
    expect(llmTurnBodies[2]).not.toContain("RkFLRV9KUEVHX0ZSQU1F");
    expect(sse).toContain("看屏并点击完成。");
  });

  it("executes openai_responses function calls via response.output_item.done with stage_narration and hud_present", async () => {
    const token = "i".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const bridgeActions: Array<{ action: string; appName?: string; mediaAction?: string }> = [];
    const mockBridge = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        action: string;
        appName?: string;
        mediaAction?: string;
      };
      bridgeActions.push(payload);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, output: `OK:${payload.action}` }));
    });

    let turn = 0;
    const mockResponsesLlm = await startMockServer((_req, res) => {
      turn += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (turn === 1) {
        res.write(
          `data: ${JSON.stringify({
            type: "response.output_item.done",
            item: {
              type: "function_call",
              call_id: "fc_open_music",
              name: "desktop_launch_app",
              arguments: JSON.stringify({ appName: "网易云音乐" }),
            },
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            type: "response.output_item.done",
            item: {
              type: "function_call",
              call_id: "fc_play_music",
              name: "desktop_media_control",
              arguments: JSON.stringify({ mediaAction: "play_pause" }),
            },
          })}\n\n`,
        );
      } else if (turn === 2) {
        res.write(
          `data: ${JSON.stringify({
            type: "response.output_item.done",
            item: {
              type: "function_call",
              call_id: "fc_hud",
              name: "hud_present",
              arguments: JSON.stringify({
                style: "subtitle",
                tone: "emerald",
                fontScale: "lg",
                content: "已为你打开网易云音乐并开始播放。",
                durationMs: 4200,
                autoDismiss: true,
              }),
            },
          })}\n\n`,
        );
      } else {
        // Model emits a short meta-confirmation after hud_present — must NOT overwrite
        // the custom emerald subtitle / 4200ms autoDismiss presentation.
        res.write(
          `data: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "已按要求在屏幕上显示。",
          })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.modelRouting.defaultProfile = {
      providerId: "custom_openai",
      model: "deepseek-flash",
      baseUrl: mockResponsesLlm.url,
      protocol: "openai_responses",
    };

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-responses-music-1",
          inputChannel: "voice",
          text: "放首歌听听",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-resp",
        hostBridgeUrl: mockBridge.url,
      }),
    });

    const sse = await res.text();
    expect(bridgeActions).toEqual([
      { action: "launch_app", appName: "网易云音乐" },
      { action: "media_control", mediaAction: "play_pause" },
    ]);
    expect(sse).toContain('"type":"stage_narration"');
    expect(sse).toContain("正在打开 网易云音乐");
    expect(sse).toContain('"type":"stage_present"');
    expect(sse).toContain('"style":"subtitle"');
    expect(sse).toContain('"durationMs":4200');
    // Must emit exactly ONE stage_present (no overwrite by trailing confirmation text)
    expect(sse.match(/"type":"stage_present"/g)?.length).toBe(1);
  });

  it("omits desktop_screenshot for explicit text-only models while keeping desktop_ocr_screen and Tool-First tools", async () => {
    const token = "j".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    let capturedToolNames: string[] = [];
    const mockLlm = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as {
        tools?: Array<{ function?: { name?: string } }>;
      };
      capturedToolNames = (body.tools ?? [])
        .map((t) => t.function?.name ?? "")
        .filter(Boolean);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "你好！需要我帮你操作什么吗？" } }],
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile = {
      providerId: "deepseek",
      model: "deepseek-chat",
      baseUrl: mockLlm.url,
    };

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-text-only-tools",
          inputChannel: "text",
          text: "帮我看下当前屏幕有什么内容？",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-text-only",
      }),
    });

    const sse = await res.text();
    // Text-only models omit desktop_screenshot while retaining native OCR + app discovery tools
    expect(capturedToolNames).toContain("desktop_ocr_screen");
    expect(capturedToolNames).toContain("desktop_list_apps");
    expect(capturedToolNames).toContain("hud_present");
    expect(capturedToolNames).not.toContain("desktop_screenshot");
    // Question reply automatically sets autoDismiss=false so user can reply
    expect(sse).toContain('"type":"stage_present"');
    expect(sse).toContain('"autoDismiss":false');
  });

  it("skips trailing summary LLM round-trip when terminal action succeeds with doneAfter=true, but retries on error", async () => {
    const token = "fast-finish-token-0123456789abcdef0123456789abcdef";
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const bridgePayloads: Array<Record<string, unknown>> = [];
    let shouldFailNextAction = false;
    const mockBridge = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      bridgePayloads.push(payload);
      res.writeHead(200, { "Content-Type": "application/json" });
      if (shouldFailNextAction) {
        shouldFailNextAction = false;
        res.end(JSON.stringify({ ok: false, output: "Browser temporarily busy" }));
        return;
      }
      res.end(JSON.stringify({ ok: true, output: "Opened URL successfully" }));
    });

    let llmCalls = 0;
    const mockLlm = await startMockServer((_req, res) => {
      llmCalls += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (llmCalls === 1 || llmCalls === 2) {
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_fast_${llmCalls}`,
                      function: {
                        name: "desktop_open_url",
                        arguments: JSON.stringify({
                          url: "https://x.com/search?q=gemini",
                          appName: "Google Chrome",
                          doneAfter: true,
                          doneSummary: "✓ 已在 X 搜索 Gemini",
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          })}\n\n`,
        );
      } else {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "打开失败，请确认浏览器可用。" } }],
          })}\n\n`,
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const cfg = createDefaultConfig();
    cfg.actionApprovalPolicy = "auto_allow";
    cfg.replyVerbosity = "concise";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    // 1. Success path: single LLM call only, no trailing summary round-trip
    const okRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-done-after-ok",
          inputChannel: "text",
          text: "打开谷歌浏览器在 X 搜索 gemini",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-fast-test",
        hostBridgeUrl: mockBridge.url,
      }),
    });
    expect(okRes.status).toBe(200);
    const okEvents = (await okRes.text())
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5).trim()) as Record<string, unknown>);
    expect(llmCalls).toBe(1);
    expect(bridgePayloads.length).toBe(1);
    // Meta fields doneAfter/doneSummary must be stripped before reaching host bridge
    expect("doneAfter" in (bridgePayloads[0] ?? {})).toBe(false);
    expect("doneSummary" in (bridgePayloads[0] ?? {})).toBe(false);
    expect(
      okEvents.some(
        (e) =>
          e["type"] === "delta" &&
          String(e["text"]).includes("✓ 已在 X 搜索 Gemini"),
      ),
    ).toBe(true);

    // 2. Error path: when tool fails, doneAfter MUST be ignored so LLM gets a chance to recover
    shouldFailNextAction = true;
    const errRes = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-done-after-fail",
          inputChannel: "text",
          text: "打开谷歌浏览器在 X 搜索 gemini",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-fast-test",
        hostBridgeUrl: mockBridge.url,
      }),
    });
    expect(errRes.status).toBe(200);
    const errText = await errRes.text();
    expect(llmCalls).toBe(3); // 1 (first test) + 1 (failed tool) + 1 (recovery/error summary)
    expect(errText).toContain("打开失败");
  });
});
