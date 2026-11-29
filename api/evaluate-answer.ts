import { createClient } from "@supabase/supabase-js";

type RequestLike = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type ResponseLike = { status: (code: number) => ResponseLike; json: (body: unknown) => void };

export default async function handler(req: RequestLike, res: ResponseLike) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const authorization = req.headers.authorization;
  const token = typeof authorization === "string" ? authorization.replace(/^Bearer\s+/i, "") : "";
  const body = req.body as { roundId?: string } | undefined;
  if (!token || !body?.roundId || !/^[0-9a-f-]{36}$/i.test(body.roundId)) {
    return res.status(400).json({ error: "Invalid request" });
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) return res.status(503).json({ error: "Supabase server configuration missing" });
  const callerClient = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const fallback = async () => {
    await callerClient.rpc("mark_my_round_ai_fallback", { p_round_id: body.roundId });
    return res.status(200).json({ fallback: true });
  };

  // AI is deliberately limited to Preview deployments. Production always keeps
  // the existing deterministic judging until explicitly enabled in a later release.
  if (process.env.VERCEL_ENV !== "preview" ||
      !process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return fallback();
  }

  try {
    const { data: userData, error: userError } = await callerClient.auth.getUser(token);
    if (userError || !userData.user) return res.status(401).json({ error: "Unauthorized" });
    const serviceClient = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: target, error: targetError } = await serviceClient.rpc("get_my_round_answer_key", { p_round_id: body.roundId, p_user_id: userData.user.id });
    if (targetError || !target?.artist || !target?.title) return fallback();

    const { data: answer, error: answerError } = await callerClient.rpc("get_my_round_answer", { p_round_id: body.roundId });
    if (answerError || !answer?.submitted) return fallback();

    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`;
    const aiResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        temperature: 0,
        max_tokens: 120,
        messages: [
          { role: "system", content: "You judge music quiz answers. Determine whether each guess identifies the same artist and song as the official answer. Accept meaningful alternate titles, subtitles, common abbreviations, transliterations and minor spelling errors. Do not accept vague fragments that do not uniquely identify the song. Return ONLY valid JSON: {\"artistCorrect\": boolean, \"titleCorrect\": boolean}." },
          { role: "user", content: JSON.stringify({ officialArtist: target.artist, officialTitle: target.title, guessedArtist: answer.guessed_artist ?? "", guessedTitle: answer.guessed_title ?? "" }) },
        ],
      }),
    });
    if (!aiResponse.ok) return fallback();
    const payload = await aiResponse.json() as { choices?: Array<{ message?: { content?: string } }> };
    const output = payload.choices?.[0]?.message?.content ?? "";
    const parsedText = output.match(/\{[\s\S]*\}/)?.[0];
    if (!parsedText) return fallback();
    const judgement = JSON.parse(parsedText) as { artistCorrect?: unknown; titleCorrect?: unknown };
    if (typeof judgement.artistCorrect !== "boolean" || typeof judgement.titleCorrect !== "boolean") return fallback();

    const { error: saveError } = await callerClient.rpc("record_my_answer_ai_evaluation", {
      p_round_id: body.roundId,
      p_artist_correct: judgement.artistCorrect,
      p_title_correct: judgement.titleCorrect,
    });
    if (saveError) return fallback();
    return res.status(200).json({ evaluated: true });
  } catch {
    return fallback();
  }
}
