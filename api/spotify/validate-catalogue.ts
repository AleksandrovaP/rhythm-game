type ApiRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
};
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
  send: (body: string) => void;
};

let cachedToken: { value: string; expiresAt: number } | null = null;

function normalize(value: string): string {
  return value.normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function primaryArtist(value: string): string {
  return normalize(value.split(/\b(?:feat(?:uring)?|ft\.?|with)\b/i)[0]);
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;
  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Spotify API credentials are not configured.");
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { Authorization: `Basic ${credentials}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) throw new Error(`Spotify authentication failed (${response.status}).`);
  const data = await response.json() as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

type Song = { id: string; title: string; artist: string; release_year: number; spotify_url: string | null };
type Track = {
  id: string; name: string; artists: Array<{ name: string }>; popularity?: number;
  album?: { name?: string; album_type?: string; release_date?: string };
};

function isLikelyStudio(track: Track, requestedTitle: string): boolean {
  const title = normalize(track.name);
  const album = normalize(track.album?.name ?? "");
  const suspicious = /\b(live|karaoke|tribute|cover|instrumental|remix|sped up|slowed|re recorded|re recorded|demo)\b/;
  if (suspicious.test(title) || suspicious.test(album)) return false;
  // Do not reject an explicitly requested live/remix title.
  if (/\b(live|remix|karaoke|instrumental)\b/.test(requestedTitle)) return true;
  return true;
}

async function resolveSong(song: Song, token: string) {
  const wantedTitle = normalize(song.title);
  const wantedArtist = primaryArtist(song.artist);
  const wantedLead = wantedArtist.includes("&") && !wantedArtist.includes(",")
    ? wantedArtist.split("&")[0].trim()
    : wantedArtist;
  let matches: Track[] = [];
  for (const query of [`track:${song.title} artist:${wantedLead}`, `track:${song.title}`]) {
    const searchUrl = new URL("https://api.spotify.com/v1/search");
    searchUrl.searchParams.set("q", query);
    searchUrl.searchParams.set("type", "track");
    searchUrl.searchParams.set("limit", "10");
    searchUrl.searchParams.set("market", "BG");
    const response = await fetch(searchUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 429) return { id: song.id, title: song.title, artist: song.artist, status: "rate_limited", retry_after: response.headers.get("Retry-After"), details: (await response.text()).slice(0, 500) };
    if (!response.ok) return { id: song.id, title: song.title, artist: song.artist, status: "spotify_error", http_status: response.status, details: (await response.text()).slice(0, 300) };
    const payload = await response.json() as { tracks?: { items?: Track[] } };
    matches = (payload.tracks?.items ?? []).filter((track) => {
      if (normalize(track.name) !== wantedTitle || !isLikelyStudio(track, wantedTitle)) return false;
      return track.artists.some((artist) => {
        const actual = normalize(artist.name);
        return actual === wantedArtist || actual === wantedLead;
      });
    });
    if (matches.length) break;
  }
  if (!matches.length) return { id: song.id, title: song.title, artist: song.artist, status: "no_exact_match" };
  matches.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  const selected = matches[0];
  return {
    id: song.id, title: song.title, artist: song.artist, status: "matched",
    spotify_url: `https://open.spotify.com/track/${selected.id}`,
    spotify_track_id: selected.id, spotify_track_name: selected.name,
    spotify_artists: selected.artists.map((artist) => artist.name),
    album: selected.album?.name ?? null, album_type: selected.album?.album_type ?? null,
    popularity: selected.popularity ?? 0,
    alternatives: matches.slice(1, 4).map((track) => ({
      spotify_track_id: track.id, name: track.name, artists: track.artists.map((artist) => artist.name),
      album: track.album?.name ?? null, popularity: track.popularity ?? 0,
    })),
  };
}
export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).send("Method not allowed");
  const read = (key: string) => {
    const value = req.query?.[key];
    return typeof value === "string" ? value : "";
  };
  const offset = Number(read("offset") || 0);
  const limit = Number(read("limit") || 10);
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    return res.status(400).send("Use offset >= 0 and limit between 1 and 20.");
  }
  const supplied = read("songs");
  try {
    let songs: Song[];
    if (supplied) {
      const parsed = JSON.parse(supplied) as Array<Partial<Song>>;
      if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 20) {
        return res.status(400).send("Provide 1 to 20 songs in the songs query parameter.");
      }
      songs = parsed.map((song, index) => ({
        id: String(song.id ?? index),
        title: String(song.title ?? "").trim(),
        artist: String(song.artist ?? "").trim(),
        release_year: Number(song.release_year ?? 0),
        spotify_url: null,
      }));
      if (songs.some((song) => !song.title || !song.artist || song.title.length > 180 || song.artist.length > 180)) {
        return res.status(400).send("Every song needs a valid title and artist.");
      }
    } else {
      const supabaseUrl = process.env.VITE_SUPABASE_URL;
      const supabaseKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
      if (!supabaseUrl || !supabaseKey) return res.status(500).send("Supabase public API configuration is missing.");
      const songsUrl = new URL("/rest/v1/songs", supabaseUrl);
      songsUrl.searchParams.set("select", "id,title,artist,release_year,spotify_url");
      songsUrl.searchParams.set("order", "artist.asc,title.asc");
      songsUrl.searchParams.set("offset", String(offset));
      songsUrl.searchParams.set("limit", String(limit));
      const songsResponse = await fetch(songsUrl, { headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } });
      if (!songsResponse.ok) return res.status(502).send(`Could not read catalogue (${songsResponse.status}).`);
      songs = await songsResponse.json() as Song[];
    }
    const token = await getAccessToken();
    const results = [];
    for (const song of songs) {
      results.push(await resolveSong(song, token));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return res.status(200).json({ offset, limit, count: results.length, results });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected catalogue validation error.";
    return res.status(502).send(message);
  }
}
