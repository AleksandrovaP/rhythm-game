import { supabase } from "./supabase";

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
};

export type RoomPlayer = {
  id: string;
  nickname: string;
  score: number;
  joined_at: string;
};

export async function createGame(nickname: string): Promise<RoomMembership> {
  const { data, error } = await supabase.rpc("create_game", {
    p_nickname: nickname,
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

export async function createFirstRound(gameId: string): Promise<CurrentRound> {
  const { data, error } = await supabase.rpc("create_first_round", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return data as CurrentRound;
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
  } | null;
  players: Array<{ id: string; nickname: string; score: number }>;
};

export async function getDisplayState(roomCode: string): Promise<DisplayState> {
  const { data, error } = await supabase.rpc("get_display_state", {
    p_room_code: roomCode,
  });
  if (error) throw error;
  return data as DisplayState;
}


export type SongCatalogEntry = {
  id: string;
  title: string;
  artist: string;
  release_year: number | null;
  spotify_url: string | null;
};

export async function getSongCatalog(): Promise<SongCatalogEntry[]> {
  const { data, error } = await supabase.rpc("get_song_catalog_spotify");
  if (error) throw error;
  return (data ?? []) as SongCatalogEntry[];
}

export type MyRoundAnswer = {
  submitted: boolean;
  timeline_position?: number;
  guessed_artist?: string | null;
  guessed_title?: string | null;
};

export async function getMyRoundAnswerSpotify(roundId: string): Promise<MyRoundAnswer> {
  const { data, error } = await supabase.rpc("get_my_round_answer_spotify", {
    p_round_id: roundId,
  });
  if (error) throw error;
  return data as MyRoundAnswer;
}

export async function getRoomPlayersSpotify(gameId: string): Promise<RoomPlayer[]> {
  const { data, error } = await supabase.rpc("get_room_players_spotify", {
    p_game_id: gameId,
  });
  if (error) throw error;
  return (data ?? []) as RoomPlayer[];
}

export async function getRoundAnswerStatusSpotify(
  roundId: string,
): Promise<{ submitted: number; total: number }> {
  const { data, error } = await supabase.rpc("get_round_answer_status_spotify", {
    p_round_id: roundId,
  });
  if (error) throw error;
  return data as { submitted: number; total: number };
}

export async function submitRoundAnswerSpotify(
  roundId: string,
  year: number,
  artist: string,
  title: string,
): Promise<void> {
  const { error } = await supabase.rpc("submit_round_answer_spotify", {
    p_round_id: roundId,
    p_timeline_position: year,
    p_guessed_artist: artist,
    p_guessed_title: title,
  });
  if (error) throw error;
}

export async function revealCurrentRoundSpotify(
  roundId: string,
  songId: string,
): Promise<void> {
  const { error } = await supabase.rpc("reveal_current_round_spotify", {
    p_round_id: roundId,
    p_song_id: songId,
  });
  if (error) throw error;
}
