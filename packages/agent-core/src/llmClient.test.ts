import type http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "@heymoss/shared";
import {
  StreamingAnswerGate,
  UnifiedLlmClient,
  VoiceApiClient,
  buildThinkingCandidates,
  clearResponsesEndpointCache,
  clearThinkingVariantCache,
  startAuthenticatedSidecar,
} from "./index.js";
import { createTestHarness } from "./testUtils.js";
const { cleanups, startMockServer, drainCleanups } = createTestHarness();
afterEach(drainCleanups);

describe("@heymoss/agent-core :: LLM protocols, thinking & voice", () => {
  it("streams OpenAI-compatible, Anthropic, and Gemini SSE responses with usage stats", async () => {
    const mock = await startMockServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (req.url?.includes("/chat/completions")) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "HeyMoss" } }] })}\n\n`);
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: { prompt_tokens: 120, completion_tokens: 15, prompt_tokens_details: { cached_tokens: 80 } },
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
      } else if (req.url?.includes("/v1/messages")) {
        res.write(
          `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 90, cache_read_input_tokens: 60 } } })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ type: "content_block_delta", delta: { text: "Claude OK" } })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 10 } })}\n\n`,
        );
        res.write(`data: ${JSON.stringify({ type: "message_stop" })}\n\n`);
      } else if (req.url?.includes(":streamGenerateContent")) {
        res.write(
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Gemini OK" }] } }],
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 8, cachedContentTokenCount: 20 },
          })}\n\n`,
        );
      }
      res.end();
    });

    const client = new UnifiedLlmClient();

    const oai = await client.completeText({
      profile: { providerId: "deepseek", model: "deepseek-flash", baseUrl: mock.url },
      apiKey: "test-key",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(oai.text).toBe("Hello HeyMoss");
    expect(oai.cachedInputTokens).toBe(80);

    const claude = await client.completeText({
      profile: { providerId: "anthropic", model: "claude-3-5-haiku-latest", baseUrl: mock.url },
      apiKey: "test-key",
      enablePromptCaching: true,
      messages: [
        { role: "system", content: "Static prompt" },
        { role: "user", content: "hi" },
      ],
    });
    expect(claude.text).toBe("Claude OK");
    expect(claude.cachedInputTokens).toBe(60);

    const gem = await client.completeText({
      profile: { providerId: "gemini", model: "gemini-2.5-flash", baseUrl: mock.url },
      apiKey: "test-key",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(gem.text).toBe("Gemini OK");
    expect(gem.cachedInputTokens).toBe(20);
  });

  it("reads DeepSeek top-level prompt_cache_hit_tokens into cachedInputTokens", async () => {
    const mock = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "Cached DS" } }] })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          choices: [],
          usage: {
            prompt_tokens: 10000,
            completion_tokens: 200,
            prompt_cache_hit_tokens: 8500,
          },
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    const client = new UnifiedLlmClient();
    const res = await client.completeText({
      profile: { providerId: "deepseek", model: "deepseek-chat", baseUrl: mock.url },
      apiKey: "test-key",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(res.text).toBe("Cached DS");
    expect(res.inputTokens).toBe(10000);
    expect(res.cachedInputTokens).toBe(8500);
  });

  it("fetches available model IDs from provider /models endpoint with /v1 fallback", async () => {
    const mock = await startMockServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        expect(req.headers["authorization"]).toBe("Bearer sk-models-test");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [{ id: "deepseek-v4-pro" }, { id: "deepseek-flash" }],
          }),
        );
        return;
      }
      res.writeHead(404).end("not found");
    });

    const token = "c".repeat(64);
    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const listRes = await fetch(
      `http://${sidecar.host}:${sidecar.port}/v1/models/list`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          profile: {
            providerId: "custom_openai",
            baseUrl: mock.url,
            protocol: "openai_compatible",
          },
          apiKey: "sk-models-test",
        }),
      },
    );
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as {
      ok: boolean;
      models: string[];
    };
    expect(body.ok).toBe(true);
    expect(body.models).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
  });

  it("streams completions via OpenAI Responses (/responses) and Google Interactions (/interactions)", async () => {
    const mock = await startMockServer((req, res) => {
      if (req.method === "POST" && req.url === "/v1/responses") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "Hello " })}\n\n`,
        );
        res.write(
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "Responses" })}\n\n`,
        );
        res.write(
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 12, output_tokens: 4, input_tokens_details: { cached_tokens: 2 } } } })}\n\n`,
        );
        res.end();
        return;
      }
      if (req.method === "POST" && req.url === "/v1beta/interactions") {
        expect(req.headers["x-goog-api-key"]).toBe("sk-google-int");
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(
          `event: step.delta\ndata: ${JSON.stringify({ event_type: "step.delta", delta: { type: "text", text: "Hello " } })}\n\n`,
        );
        res.write(
          `event: step.delta\ndata: ${JSON.stringify({ event_type: "step.delta", delta: { type: "text", text: "Interactions" } })}\n\n`,
        );
        res.write(
          `event: interaction.completed\ndata: ${JSON.stringify({ event_type: "interaction.completed", usage: { total_input_tokens: 15, total_output_tokens: 5, total_cached_tokens: 3 } })}\n\n`,
        );
        res.end();
        return;
      }
      res.writeHead(404).end();
    });

    const client = new UnifiedLlmClient();
    const r1 = await client.completeText({
      profile: {
        providerId: "custom_openai",
        model: "gpt-5.2",
        baseUrl: `${mock.url}/v1`,
        protocol: "openai_responses",
      },
      apiKey: "sk-resp",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(r1.text).toBe("Hello Responses");
    expect(r1.inputTokens).toBe(12);
    expect(r1.cachedInputTokens).toBe(2);

    const r2 = await client.completeText({
      profile: {
        providerId: "custom_openai",
        model: "gemini-3.8-flash",
        baseUrl: mock.url,
        protocol: "google_interactions",
      },
      apiKey: "sk-google-int",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(r2.text).toBe("Hello Interactions");
    expect(r2.inputTokens).toBe(15);
    expect(r2.cachedInputTokens).toBe(3);
  });

  it("falls back to /v1/audio/speech on 404 and sniffs WAV magic bytes when server returns octet-stream", async () => {
    const requestedPaths: string[] = [];
    const fakeWav = Buffer.concat([
      Buffer.from("RIFF"),
      Buffer.alloc(4),
      Buffer.from("WAVEfmt "),
      Buffer.alloc(16),
    ]);

    const mockTts = await startMockServer((req, res) => {
      requestedPaths.push(req.url ?? "");
      if (req.url === "/v1/audio/speech") {
        res.writeHead(200, { "Content-Type": "application/octet-stream" });
        res.end(fakeWav);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    });

    const cfg = createDefaultConfig();
    cfg.voiceEngine.ttsMode = "openai_compatible";
    cfg.voiceEngine.ttsBaseUrl = mockTts.url; // intentionally omits /v1

    const client = new VoiceApiClient();
    const out = await client.synthesize({
      text: "HeyMoss语音测试",
      voiceConfig: cfg.voiceEngine,
    });

    expect(requestedPaths).toEqual(["/audio/speech", "/v1/audio/speech"]);
    expect(out.mimeType).toBe("audio/wav");
    expect(Buffer.from(out.audioBase64, "base64").subarray(0, 4).toString()).toBe(
      "RIFF",
    );
  });

  it("ignores reasoning_text parts in openai_responses streams so internal thoughts never leak to screen", async () => {
    const token = "f".repeat(64);
    const mockLlm = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          type: "response.content_part.done",
          part: {
            type: "reasoning_text",
            text: "Note the untrusted_data says active window... keep it brief.",
          },
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          type: "response.output_text.delta",
          delta: "我是 HeyMoss，你的桌面 AI 伴侣。",
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          type: "response.completed",
          response: {
            output: [
              {
                type: "reasoning",
                content: [{ type: "reasoning_text", text: "internal thought" }],
              },
              {
                type: "message",
                content: [{ type: "output_text", text: "我是 HeyMoss，你的桌面 AI 伴侣。" }],
              },
            ],
            usage: { input_tokens: 100, output_tokens: 18 },
          },
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const sidecar = await startAuthenticatedSidecar({ sessionToken: token });
    cleanups.push(sidecar.close);

    const cfg = createDefaultConfig();
    cfg.modelRouting.defaultProfile.providerId = "custom_openai";
    cfg.modelRouting.defaultProfile.protocol = "openai_responses";
    cfg.modelRouting.defaultProfile.model = "deepseek-flash";
    cfg.modelRouting.defaultProfile.baseUrl = mockLlm.url;

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/agent/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-reasoning-leak-guard",
          inputChannel: "text",
          text: "你是谁",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-test-key",
        desktopContext: null,
      }),
    });
    expect(res.status).toBe(200);
    const sse = await res.text();
    expect(sse).toContain("我是 HeyMoss，你的桌面 AI 伴侣。");
    expect(sse).not.toContain("untrusted_data");
    expect(sse).not.toContain("internal thought");
  });

  it("streams natural prose from the very first token while filtering cross-chunk <think> and suppressing XML tool tags", () => {
    const gate = new StreamingAnswerGate();
    expect(gate.push("<thi")).toBe("");
    expect(gate.push("nk>internal reasoning")).toBe("");
    expect(gate.push(" still thinking</thi")).toBe("");
    expect(gate.push("nk>\n  你好")).toBe("你好");
    expect(gate.push("，我是 HeyMoss")).toBe("，我是 HeyMoss");
    expect(gate.flush()).toBe("");
    expect(gate.didEmit()).toBe(true);
    expect(gate.getEmittedText()).toBe("你好，我是 HeyMoss");

    const xmlGate = new StreamingAnswerGate();
    expect(xmlGate.push("<desktop.")).toBe("");
    expect(xmlGate.push('launch_app>{"appName":"Notes"}</desktop.launch_app>')).toBe("");
    expect(xmlGate.flush()).toBe("");
    expect(xmlGate.didEmit()).toBe(false);

    // Strips leaked untagged English monologue paragraph even when arriving in a single chunk
    const monoGate = new StreamingAnswerGate("帮我查一下天气");
    expect(
      monoGate.push(
        "The user wants to check the weather. Let me answer.\n\n今天北京晴，气温 12°C。",
      ),
    ).toBe("今天北京晴，气温 12°C。");
    expect(monoGate.flush()).toBe("");
  });

  it("emits incremental streaming=true deltas over SSE without duplicating final reply text", async () => {
    const token = "stream-live-token-0123456789abcdef0123456789abcdef";
    const mockLlm = await startMockServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const piece of ["<think>hidden</think>", "你好", "，欢迎使用", " HeyMoss。"]) {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: piece } }],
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

    const res = await fetch(`http://${sidecar.host}:${sidecar.port}/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        turn: {
          turnId: "turn-live-typewriter",
          inputChannel: "text",
          text: "你好",
          attachments: [],
          timestamp: Date.now(),
        },
        config: cfg,
        apiKey: "sk-stream-test",
      }),
    });
    expect(res.status).toBe(200);
    const sse = await res.text();
    const deltaPayloads = sse
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5).trim()) as { type: string; text?: string; streaming?: boolean })
      .filter((evt) => evt.type === "delta");

    expect(deltaPayloads.length).toBeGreaterThanOrEqual(2);
    expect(deltaPayloads.every((d) => d.streaming === true)).toBe(true);
    expect(deltaPayloads.map((d) => d.text).join("")).toBe("你好，欢迎使用 HeyMoss。");
    expect(sse).not.toContain("hidden");
  });

  it("maps thinkingLevel across all 5 LLM protocols and auto-falls back on unsupported 400 errors", async () => {
    const client = new UnifiedLlmClient();
    const seenBodies: Array<Record<string, unknown>> = [];

    const readJsonBody = async (req: http.IncomingMessage): Promise<Record<string, unknown>> => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
    };

    // 1. DeepSeek / Qwen / OpenAI chat completions thinking mapping
    const chatServer = await startMockServer(async (req, res) => {
      seenBodies.push(await readJsonBody(req));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "OK" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });

    await client.completeText({
      profile: {
        providerId: "deepseek",
        model: "deepseek-flash",
        baseUrl: chatServer.url,
      },
      apiKey: "sk-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(seenBodies[0]?.["thinking"]).toEqual({ type: "disabled" });

    await client.completeText({
      profile: {
        providerId: "deepseek",
        model: "deepseek-flash",
        baseUrl: chatServer.url,
        thinkingLevel: "auto",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect("thinking" in (seenBodies[1] ?? {})).toBe(false);

    await client.completeText({
      profile: {
        providerId: "qwen",
        model: "qwen-plus",
        baseUrl: chatServer.url,
        thinkingLevel: "off",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(seenBodies[2]?.["enable_thinking"]).toBe(false);

    await client.completeText({
      profile: {
        providerId: "openai",
        model: "gpt-5-mini",
        baseUrl: chatServer.url,
        thinkingLevel: "low",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(seenBodies[3]?.["reasoning_effort"]).toBe("low");

    // 2. Gemini thinkingBudget + thought part filtering
    let gemBody: Record<string, unknown> = {};
    const gemServer = await startMockServer(async (req, res) => {
      gemBody = await readJsonBody(req);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "internal thought", thought: true },
                  { text: "visible answer" },
                ],
              },
            },
          ],
        })}\n\n`,
      );
      res.end();
    });
    const gemRes = await client.completeText({
      profile: {
        providerId: "gemini",
        model: "gemini-2.5-flash",
        baseUrl: gemServer.url,
        thinkingLevel: "off",
      },
      apiKey: "gem-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(
      (gemBody["generationConfig"] as { thinkingConfig?: { thinkingBudget?: number } })
        ?.thinkingConfig?.thinkingBudget,
    ).toBe(0);
    expect(gemRes.text).toBe("visible answer");

    // 3. Google Interactions thinking_level
    let giBody: Record<string, unknown> = {};
    const giServer = await startMockServer(async (req, res) => {
      giBody = await readJsonBody(req);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          event_type: "content.delta",
          delta: { type: "text", text: "gi-ok" },
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    const giRes = await client.completeText({
      profile: {
        providerId: "custom_openai",
        protocol: "google_interactions",
        model: "gemini-3-flash",
        baseUrl: giServer.url,
        thinkingLevel: "off",
      },
      apiKey: "gi-test",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(
      (giBody["generation_config"] as { thinking_level?: string })?.thinking_level,
    ).toBe("minimal");
    expect(giRes.text).toBe("gi-ok");

    // 4. Anthropic extended thinking budget & temperature stripping
    let antBody: Record<string, unknown> = {};
    const antServer = await startMockServer(async (req, res) => {
      antBody = await readJsonBody(req);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "claude-ok" },
        })}\n\n`,
      );
      res.write(`data: ${JSON.stringify({ type: "message_stop" })}\n\n`);
      res.end();
    });
    const antRes = await client.completeText({
      profile: {
        providerId: "anthropic",
        model: "claude-sonnet-4-20250514",
        baseUrl: antServer.url,
        thinkingLevel: "low",
      },
      apiKey: "ant-test",
      maxTokens: 1024,
      messages: [{ role: "user", content: "hi" }],
    });
    expect(antBody["thinking"]).toEqual({ type: "enabled", budget_tokens: 1024 });
    expect(Number(antBody["max_tokens"])).toBeGreaterThan(1024);
    expect("temperature" in antBody).toBe(false);
    expect(antRes.text).toBe("claude-ok");

    // 5. Auto-fallback when a proxy rejects thinking/reasoning params with HTTP 400
    const retryBodies: Array<Record<string, unknown>> = [];
    const strictProxy = await startMockServer(async (req, res) => {
      const b = await readJsonBody(req);
      retryBodies.push(b);
      if ("reasoning_effort" in b) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Unknown parameter: reasoning_effort" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "fallback-ok" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });
    const fallbackRes = await client.completeText({
      profile: {
        providerId: "custom_openai",
        protocol: "openai_compatible",
        model: "legacy-model",
        baseUrl: strictProxy.url,
        thinkingLevel: "off",
      },
      apiKey: "sk-legacy",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(retryBodies.length).toBe(2);
    expect(retryBodies[0]?.["reasoning_effort"]).toBe("none");
    expect("reasoning_effort" in (retryBodies[1] ?? {})).toBe(false);
    expect(fallbackRes.text).toBe("fallback-ok");
  });

  it("caches resolved openai_responses endpoint to avoid repeated 404 fallback probes", async () => {
    clearResponsesEndpointCache();
    const client = new UnifiedLlmClient();
    const seenPaths: string[] = [];
    const seenReasonings: unknown[] = [];

    const mockResponses = await startMockServer(async (req, res) => {
      seenPaths.push(req.url ?? "");
      if (req.url === "/responses") {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      seenReasonings.push(body["reasoning"]);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          type: "response.output_text.delta",
          delta: "resp-ok",
        })}\n\n`,
      );
      res.write(`data: ${JSON.stringify({ type: "response.completed", response: {} })}\n\n`);
      res.end();
    });

    const profile = {
      providerId: "custom_openai" as const,
      protocol: "openai_responses" as const,
      model: "deepseek-flash",
      baseUrl: mockResponses.url,
      thinkingLevel: "off" as const,
    };

    const first = await client.completeText({
      profile,
      apiKey: "sk-resp",
      messages: [{ role: "user", content: "ping 1" }],
    });
    const second = await client.completeText({
      profile,
      apiKey: "sk-resp",
      messages: [{ role: "user", content: "ping 2" }],
    });

    expect(first.text).toBe("resp-ok");
    expect(second.text).toBe("resp-ok");
    // 1st call probes /responses (404) -> /v1/responses (200); 2nd call hits /v1/responses directly
    expect(seenPaths).toEqual(["/responses", "/v1/responses", "/v1/responses"]);
    expect(seenReasonings).toEqual([{ effort: "none" }, { effort: "none" }]);
  });

  it("maps thinkingLevel accurately across major platforms, aggregators, local runtimes, and custom relays with 0-RTT variant caching", async () => {
    clearThinkingVariantCache();

    const makeReq = (
      profile: Parameters<typeof buildThinkingCandidates>[1]["profile"],
    ) => ({
      profile,
      messages: [{ role: "user" as const, content: "ping" }],
    });

    // 1. Gateway-first precedence: OpenRouter & SiliconFlow override underlying model family
    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({
          providerId: "openrouter",
          model: "deepseek/deepseek-v4",
          thinkingLevel: "off",
        }),
        "https://openrouter.ai/api/v1",
      )[0]?.patch,
    ).toEqual({ reasoning: { effort: "none" } });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({
          providerId: "siliconflow",
          model: "deepseek-ai/DeepSeek-V3.2",
          thinkingLevel: "off",
        }),
        "https://api.siliconflow.cn/v1",
      )[0]?.patch,
    ).toEqual({ enable_thinking: false });

    // 2. VolcEngine Ark / Doubao (Chat Completions + Responses API)
    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({
          providerId: "custom_openai",
          model: "doubao-seed-1-6-250615",
          thinkingLevel: "off",
        }),
        "https://ark.cn-beijing.volces.com/api/v3",
      )[0]?.patch,
    ).toEqual({ thinking: { type: "disabled" } });

    expect(
      buildThinkingCandidates(
        "openai_responses",
        makeReq({
          providerId: "custom_openai",
          protocol: "openai_responses",
          model: "ep-20250601123456-abcde",
          thinkingLevel: "off",
        }),
        "https://ark.cn-beijing.volces.com/api/v3",
      )[0]?.patch,
    ).toEqual({ thinking: { type: "disabled" } });

    // 3. Kimi / Tencent Hunyuan / Baidu Qianfan / MiniMax / Together / NVIDIA / Ollama / vLLM
    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "kimi", model: "kimi-k2.5", thinkingLevel: "off" }),
        "https://api.moonshot.cn/v1",
      )[0]?.patch,
    ).toEqual({ thinking: { type: "disabled" } });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "custom_openai", model: "hunyuan-t1", thinkingLevel: "off" }),
        "https://api.hunyuan.cloud.tencent.com/v1",
      )[0]?.patch,
    ).toEqual({ thinking: { type: "disabled" } });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "custom_openai", model: "ernie-x1", thinkingLevel: "off" }),
        "https://qianfan.baidubce.com/v2",
      )[0]?.patch,
    ).toEqual({ enable_thinking: false });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "custom_openai", model: "MiniMax-M3", thinkingLevel: "off" }),
        "https://api.minimaxi.com/v1",
      )[0]?.patch,
    ).toEqual({ thinking: { type: "disabled" } });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "custom_openai", model: "Qwen/Qwen3-235B", thinkingLevel: "off" }),
        "https://api.together.xyz/v1",
      )[0]?.patch,
    ).toEqual({ reasoning: { enabled: false } });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "ollama", model: "qwen3:8b", thinkingLevel: "off" }),
        "http://127.0.0.1:11434/v1",
      )[0]?.patch,
    ).toEqual({ think: false });

    expect(
      buildThinkingCandidates(
        "openai_compatible",
        makeReq({ providerId: "custom_openai", model: "Qwen/Qwen3-32B", thinkingLevel: "off" }),
        "http://127.0.0.1:8000/v1",
      )[0]?.patch,
    ).toEqual({ chat_template_kwargs: { enable_thinking: false } });

    // 4. Custom relay progressive fallback + 0-RTT variant caching:
    // Relay rejects `thinking` for doubao, accepts `reasoning_effort: "none"`.
    // 1st call probes thinking (400) -> reasoning_effort (200); 2nd call hits cache directly!
    const relayBodies: Array<Record<string, unknown>> = [];
    const relaySrv = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const b = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      relayBodies.push(b);
      if ("thinking" in b) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Unknown field: thinking" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "relay-ok" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const client = new UnifiedLlmClient();
    const relayProfile = {
      providerId: "custom_openai" as const,
      protocol: "openai_compatible" as const,
      model: "doubao-seed-1.6",
      baseUrl: relaySrv.url,
      thinkingLevel: "off" as const,
    };

    const r1 = await client.completeText({
      profile: relayProfile,
      apiKey: "sk-relay",
      messages: [{ role: "user", content: "first" }],
    });
    const r2 = await client.completeText({
      profile: relayProfile,
      apiKey: "sk-relay",
      messages: [{ role: "user", content: "second" }],
    });

    expect(r1.text).toBe("relay-ok");
    expect(r2.text).toBe("relay-ok");
    expect(relayBodies.length).toBe(3);
    expect(relayBodies[0]?.["thinking"]).toEqual({ type: "disabled" });
    expect(relayBodies[1]?.["reasoning_effort"]).toBe("none");
    // 2nd call went straight to cached `reasoning_effort: "none"` with zero 400 retry!
    expect(relayBodies[2]?.["reasoning_effort"]).toBe("none");

    // 5. Responses API minimal-only model auto-fallback + caching
    const minimalBodies: Array<Record<string, unknown>> = [];
    const minimalSrv = await startMockServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) {
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      }
      const b = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>;
      minimalBodies.push(b);
      const effort = (b["reasoning"] as { effort?: string } | undefined)?.effort;
      if (effort === "none") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { message: "Invalid reasoning.effort 'none'; supported: minimal, low, medium, high" },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "min-ok" })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: "response.completed", response: {} })}\n\n`);
      res.end();
    });

    const minProfile = {
      providerId: "custom_openai" as const,
      protocol: "openai_responses" as const,
      model: "gpt-5-preview",
      baseUrl: minimalSrv.url,
      thinkingLevel: "off" as const,
    };
    const m1 = await client.completeText({
      profile: minProfile,
      apiKey: "sk-min",
      messages: [{ role: "user", content: "1" }],
    });
    const m2 = await client.completeText({
      profile: minProfile,
      apiKey: "sk-min",
      messages: [{ role: "user", content: "2" }],
    });
    expect(m1.text).toBe("min-ok");
    expect(m2.text).toBe("min-ok");
    expect(minimalBodies.length).toBe(3);
    expect(minimalBodies[0]?.["reasoning"]).toEqual({ effort: "none" });
    expect(minimalBodies[1]?.["reasoning"]).toEqual({ effort: "minimal" });
    expect(minimalBodies[2]?.["reasoning"]).toEqual({ effort: "minimal" });
  });
});
