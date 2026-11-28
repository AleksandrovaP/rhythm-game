import { supabase } from "./supabase";

export type RoomMembership = {
  game_id: string;
  room_code: string;
  player_id: string;
  nickname: string;
  role: "host" | "player";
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
