type ApiRequest = {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
};
type ApiResponse = {
  status: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => void;
  send: (body: string) => void;
  redirect: (status: number, url: string) => void;
};

let cachedToken: { value: string; expiresAt: number } | null = null;

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) {
    return cachedToken.value;
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Spotify API credentials are not configured for this deployment.");
  }

  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Spotify authentication failed (${response.status}): ${details.slice(0, 300)}`);
  }

  const data = await response.json() as { access_token: string; expires_in: number };
  cachedToken = {
    value: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return data.access_token;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).send("Method not allowed");
  }

  const read = (key: string) => {
    const value = req.query?.[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const artist = read("artist");
  const title = read("title");
  const year = read("year");

  if (!artist || !title || artist.length > 180 || title.length > 180) {
    return res.status(400).send("Missing or invalid artist/title.");
  }

  try {
    const token = await getAccessToken();
    // Do not filter by year: Spotify's album release year may differ from the original single year.
    const query = `track:${title} artist:${artist}`;

    const searchUrl = new URL("https://api.spotify.com/v1/search");
    searchUrl.searchParams.set("q", query);
    searchUrl.searchParams.set("type", "track");
    searchUrl.searchParams.set("limit", "10");
    searchUrl.searchParams.set("market", "BG");

    const searchResponse = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!searchResponse.ok) {
      const details = await searchResponse.text();
      return res.status(searchResponse.status === 429 ? 503 : 502)
        .send(`Spotify search failed: ${details.slice(0, 250)}`);
    }

    const payload = await searchResponse.json() as {
      tracks?: { items?: Array<{
        id: string;
        name: string;
        artists: Array<{ name: string }>;
        popularity?: number;
        album?: { images?: Array<{ url: string }> };
      }> };
    };
    const wantedTitle = normalize(title);
    const wantedArtist = normalize(artist)
      .replace(/\b(feat|featuring|ft|with|and)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const matches = (payload.tracks?.items ?? []).flatMap((track) => {
      const actualTitle = normalize(track.name);
      const titleMatches = actualTitle === wantedTitle;
      const artists = track.artists.map((item) => normalize(item.name));
      const artistMatches = artists.some((name) =>
        name === wantedArtist || wantedArtist.includes(name) || name.includes(wantedArtist)
      );
      return titleMatches && artistMatches ? [track] : [];
    });

    if (matches.length === 0) {
      return res.status(404).send("Не намерих достатъчно точно съвпадение в Spotify за тази песен.");
    }

    const selected = matches.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0];
    if (read("cover") === "1") {
      const coverUrl = selected.album?.images?.[0]?.url ?? null;
      res.setHeader("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800");
      return res.status(200).send(JSON.stringify({ cover_url: coverUrl }));
    }
    return res.redirect(302, `https://open.spotify.com/track/${selected.id}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected Spotify resolver error.";
    return res.status(502).send(message);
  }
}
