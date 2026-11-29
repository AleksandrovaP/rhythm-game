import { supabase } from "./supabase";

export type GameSettings = {
  roundCount: 10 | 15 | 20 | 30;
  decades: number[];
  genres: string[];
};

export type RoomMembership = {
  game_id: string;
  room_code: string;
  player_id: string;
  nickname: string;
  role: "host" | "player";
};

export type CurrentRound = {
  round_id: string;
  round_number: number;
  status: string;
  song_title?: string;
  song_artist?: string;
  release_year?: number | null;
  spotify_url?: string | null;
  spotify_opened_at?: string | null;
  ai_fallback?: boolean;
};

export type RoomPlayer = {
  id: string;
  nickname: string;
  score: number;
  joined_at: string;
};

export type RoundPlayerStatus = {
  player_id: string;
  nickname: string;
  submitted: boolean;
};

export async function getAvailableSongCount(settings: GameSettings): Promise<number> {
  const { data, error } = await supabase.rpc("get_available_song_count", {
    p_settings: settings,
  });
  if (error) throw error;
  return Number(data ?? 0);
}

export async function createGame(nickname: string, settings: GameSettings): Promise<RoomMembership> {
  const { data, error } = await supabase.rpc("create_game", {
    p_nickname: nickname,
    p_settings: settings,
  });
  if (error) throw error;
  return data as RoomMembership;
}

export async function joinGame(
  roomCode: string,
  nickname: string,
): Promise<RoomMembership> {
  const { data, error } = await supabase.rpc("join_game", {
    p_room_code: roomCode,
    p_nickname: nickname,
  });
  if (error) throw error;
  return data as RoomMembership;
}

export async function startGame(gameId: string): Promise<void> {
  const { error } = await supabase.rpc("start_game", {
    p_game_id: gameId,
  });
  if (error) throw error;
}

export async function finishGameEarly(gameId: string): Promise<{ status: "finished"; current_round_scored: boolean; round_number?: number }> {
  const { data, error } = await supabase.rpc("finish_game_early", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as { status: "finished"; current_round_scored: boolean; round_number?: number };
}

export async function createFirstRound(gameId: string): Promise<CurrentRound> {
  const { data, error } = await supabase.rpc("create_first_round", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as CurrentRound;
}

export async function markRoundSpotifyOpened(roundId: string): Promise<void> {
  const { error } = await supabase.rpc("mark_round_spotify_opened", {
    p_round_id: roundId,
  });
  if (error) throw error;
}

export async function revealCurrentRound(roundId: string): Promise<void> {
  const { error } = await supabase.rpc("reveal_current_round", {
    p_round_id: roundId,
  });
  if (error) throw error;
}

export async function createNextRound(gameId: string): Promise<CurrentRound> {
  const { data, error } = await supabase.rpc("create_next_round", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as CurrentRound;
}

export async function getCurrentRound(gameId: string): Promise<CurrentRound | null> {
  const { data, error } = await supabase.rpc("get_current_round", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as CurrentRound | null;
}

export async function submitRoundAnswer(
  roundId: string,
  year: number,
  artist: string,
  title: string,
): Promise<void> {
  const { error } = await supabase.rpc("submit_round_answer", {
    p_round_id: roundId,
    p_timeline_position: year,
    p_guessed_artist: artist,
    p_guessed_title: title,
  });
  if (error) throw error;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) {
    await supabase.rpc("mark_my_round_ai_fallback", { p_round_id: roundId });
    return;
  }
  try {
    const response = await fetch("/api/evaluate-answer", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ roundId }),
    });
    if (!response.ok) throw new Error("AI evaluation unavailable");
  } catch {
    await supabase.rpc("mark_my_round_ai_fallback", { p_round_id: roundId });
  }
}

export async function getRoundAnswerStatus(
  roundId: string,
): Promise<{ submitted: number; total: number }> {
  const { data, error } = await supabase.rpc("get_round_answer_status", {
    p_round_id: roundId,
  });
  if (error) throw error;
  return data as { submitted: number; total: number };
}

export async function getRoundPlayerStatuses(roundId: string): Promise<RoundPlayerStatus[]> {
  const { data, error } = await supabase.rpc("get_round_player_statuses", {
    p_round_id: roundId,
  });
  if (error) throw error;
  return (data ?? []) as RoundPlayerStatus[];
}

export async function getRoomStatus(
  gameId: string,
): Promise<"waiting" | "playing" | "finished"> {
  const { data, error } = await supabase.rpc("get_game_status", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as "waiting" | "playing" | "finished";
}

export async function getRoomPlayers(gameId: string): Promise<RoomPlayer[]> {
  const { data, error } = await supabase.rpc("get_room_players", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return (data ?? []) as RoomPlayer[];
}

export function subscribeToRoomPlayers(
  gameId: string,
  onChange: () => void,
) {
  return supabase
    .channel(`room-players-${gameId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "players",
        filter: `game_id=eq.${gameId}`,
      },
      onChange,
    )
    .subscribe();
}

export type DisplayState = {
  room_code: string;
  game_status: "waiting" | "playing" | "finished";
  round: {
    round_number: number;
    status: "active" | "revealed";
    song_title?: string;
    song_artist?: string;
    release_year?: number;
    spotify_url?: string | null;
  } | null;
  rounds: Array<{ round_number: number }>;
  players: Array<{
    id: string;
    nickname: string;
    score: number;
    submitted: boolean;
    current_round_answer: { artist: string | null; title: string | null; year: number | null; response_time_seconds: number } | null;
    round_scores: Array<{ round_number: number; score: number; response_time_seconds: number | null }>;
  }>;
};

export async function getDisplayState(roomCode: string): Promise<DisplayState> {
  const { data, error } = await supabase.rpc("get_display_state", {
    p_room_code: roomCode,
  });
  if (error) throw error;
  return data as DisplayState;
}


export type MyRoundAnswer = {
  submitted: boolean;
  timeline_position?: number;
  guessed_artist?: string | null;
  guessed_title?: string | null;
  score?: number;
  year_points?: number;
  artist_points?: number;
  title_points?: number;
  response_time_seconds?: number;
};

export async function getMyRoundAnswer(roundId: string): Promise<MyRoundAnswer> {
  const { data, error } = await supabase.rpc("get_my_round_answer", {
    p_round_id: roundId,
  });
  if (error) throw error;
  return data as MyRoundAnswer;
}
