import { useEffect, useState } from "react";
import { getOrCreateAnonymousSession } from "./lib/auth";
import { createFirstRound, createGame, createNextRound, getAvailableSongCount, getCurrentRound, markRoundSpotifyOpened, getRoomPlayers, getRoomStatus, getRoundAnswerStatus, getRoundPlayerStatuses, getMyRoundAnswer, joinGame, revealCurrentRound, startGame as startRoomGame, submitRoundAnswer, subscribeToRoomPlayers, type CurrentRound, type GameSettings, type RoomMembership, type RoomPlayer, getDisplayState, finishGameEarly, type DisplayState, type MyRoundAnswer, type RoundPlayerStatus } from "./lib/games";
import { Music2, Crown, Tv, Smartphone, Users, Play, RotateCcw, Check, Sparkles, Flag } from "lucide-react";

function getDisplayCodeFromUrl(): string {
  try {
    return (new URLSearchParams(window.location.search).get("display") ?? "")
      .trim()
      .toLocaleUpperCase("bg-BG")
      .replace(/\s+/g, "");
  } catch {
    return "";
  }
}

function joinErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("Room not found")) return "Не откриваме стая с този код. Провери го и опитай отново.";
  if (message.includes("Game has already started")) return "Тази игра вече е започнала и не приема нови участници.";
  if (message.includes("Game has already finished")) return "Тази игра вече е приключила.";
  if (message.includes("already joined")) return "Вече си участник в тази стая.";
  return "Неуспешно присъединяване към стаята. Опитай отново.";
}

function displayErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("Room not found")) return "Не откриваме стая с този код. Провери го и опитай отново.";
  return "Неуспешно свързване с TV стаята. Провери кода и опитай отново.";
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
  }
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function spotifyPlayHref(round: CurrentRound): string {
  const existing = round.spotify_url ?? "";
  if (/^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]+/.test(existing)) return existing;
  const params = new URLSearchParams({
    artist: round.song_artist ?? "",
    title: round.song_title ?? "",
    year: String(round.release_year ?? ""),
  });
  return `/api/spotify/resolve?${params.toString()}`;
}

export default function App() {
  const [view, setView] = useState<"home" | "lobby" | "display">(() => {
    if (getDisplayCodeFromUrl()) return "display";
    try { return sessionStorage.getItem("rhythm-room") ? "lobby" : "home"; } catch { return "home"; }
  });
  const [authStatus, setAuthStatus] = useState<"loading" | "ready" | "error">("loading");
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomMembership | null>(() => {
    try {
      const raw = sessionStorage.getItem("rhythm-room");
      return raw ? JSON.parse(raw) as RoomMembership : null;
    } catch { return null; }
  });
  const [roomPlayers, setRoomPlayers] = useState<RoomPlayer[]>([]);
  const [currentRound, setCurrentRound] = useState<CurrentRound | null>(null);
  const [roomStatus, setRoomStatus] = useState<"waiting" | "playing" | "finished">("waiting");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [roomError, setRoomError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [displayEntryError, setDisplayEntryError] = useState<string | null>(null);
  const [roomBusy, setRoomBusy] = useState(false);
  const [answerYear, setAnswerYear] = useState(2000);
  const [answerYearInput, setAnswerYearInput] = useState("2000");
  const [answerArtist, setAnswerArtist] = useState("");
  const [answerTitle, setAnswerTitle] = useState("");
  const [answerSubmitted, setAnswerSubmitted] = useState(false);
  const [answerHydrated, setAnswerHydrated] = useState(false);
  const [answerStatus, setAnswerStatus] = useState<{ submitted: number; total: number } | null>(null);
  const [roundPlayerStatuses, setRoundPlayerStatuses] = useState<RoundPlayerStatus[]>([]);
  const [myRoundAnswer, setMyRoundAnswer] = useState<MyRoundAnswer | null>(null);
  const [displayCode, setDisplayCode] = useState(() => getDisplayCodeFromUrl());
  const [displayConnectedCode, setDisplayConnectedCode] = useState(() => getDisplayCodeFromUrl());
  const [displayState, setDisplayState] = useState<DisplayState | null>(null);
  const [displayError, setDisplayError] = useState<string | null>(null);
  const [displayCoverUrl, setDisplayCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getOrCreateAnonymousSession()
      .then((user) => {
        if (!active) return;
        setAuthUserId(user.id);
        setAuthStatus("ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(error instanceof Error ? error.message : "Неуспешна връзка със Supabase.");
        setAuthStatus("error");
      });
    return () => { active = false; };
  }, []);
  const [hostName, setHostName] = useState("");
  const [hideHostSongDetails, setHideHostSongDetails] = useState(false);
  const [roundCount, setRoundCount] = useState<GameSettings["roundCount"]>(15);
  const decadeOptions = [1970, 1980, 1990, 2000, 2010, 2020];
  const internationalGenreOptions = ["pop", "rock", "dance_rnb", "hiphop_rap", "disco", "other"];
  const bulgarianGenreOptions = ["bg_pop", "bg_rock", "bg_estrada", "bg_pop_folk", "bg_folk", "bg_other"];
  const [selectedDecades, setSelectedDecades] = useState<number[]>([1970, 1980, 1990, 2000, 2010, 2020]);
  const [selectedGenres, setSelectedGenres] = useState<string[]>(["pop", "rock", "dance_rnb", "hiphop_rap", "disco", "other", "bg_pop", "bg_rock", "bg_estrada", "bg_pop_folk", "bg_folk", "bg_other"]);
  const toggleOption = <T,>(current: T[], value: T, allOptions: T[], setValue: (next: T[]) => void) => {
    const effectiveSelection = current.length === 0 ? allOptions : current;
    setValue(effectiveSelection.includes(value)
      ? effectiveSelection.filter((item) => item !== value)
      : [...effectiveSelection, value]);
  };
  const [availableSongCount, setAvailableSongCount] = useState<number | null>(null);
  const [settingsCountError, setSettingsCountError] = useState<string | null>(null);
  const gameSettings: GameSettings = { roundCount, decades: selectedDecades, genres: selectedGenres };
  const nicknameValid = hostName.trim().length > 0;

  useEffect(() => {
    if (authStatus !== "ready") return;
    let active = true;
    setAvailableSongCount(null);
    setSettingsCountError(null);
    getAvailableSongCount(gameSettings)
      .then((count) => { if (active) setAvailableSongCount(count); })
      .catch((error: unknown) => {
        if (active) setSettingsCountError(error instanceof Error ? error.message : "Неуспешна проверка на каталога.");
      });
    return () => { active = false; };
  }, [authStatus, roundCount, selectedDecades, selectedGenres]);

  useEffect(() => {
    if (!room) return;
    let active = true;
    const refresh = async () => {
      try {
        const [list, status, activeRound] = await Promise.all([
          getRoomPlayers(room.game_id),
          getRoomStatus(room.game_id),
          getCurrentRound(room.game_id),
        ]);
        if (active) {
          setRoomPlayers(list);
          setRoomStatus(status);
          setCurrentRound(activeRound);
          if (activeRound?.status === "active") {
            try {
              setRoundPlayerStatuses(await getRoundPlayerStatuses(activeRound.round_id));
            } catch {
              setRoundPlayerStatuses([]);
            }
          } else {
            setRoundPlayerStatuses([]);
          }
          if (room.role === "host" && activeRound) {
            try {
              setAnswerStatus(await getRoundAnswerStatus(activeRound.round_id));
            } catch {
              setAnswerStatus(null);
            }
          }
        }
      } catch (error) {
        if (active) setRoomError(error instanceof Error ? error.message : "Неуспешно зареждане на играчите.");
      }
    };
    void refresh();
    const channel = subscribeToRoomPlayers(room.game_id, () => { void refresh(); });
    // Poll as a fallback: Realtime events are RLS-filtered, so players may
    // not receive events for other players' rows.
    const pollId = window.setInterval(() => { void refresh(); }, 2000);
    return () => {
      active = false;
      window.clearInterval(pollId);
      void channel.unsubscribe();
    };
  }, [room]);
  // Keep the TV display awake while the dedicated display view is open.
  // Browsers release the lock when the document becomes hidden, so request it again
  // when the TV browser brings the page back to the foreground.
  useEffect(() => {
    if (view !== "display" || !displayConnectedCode || !("wakeLock" in navigator)) return;

    let active = true;
    let wakeLock: WakeLockSentinel | null = null;

    const requestWakeLock = async () => {
      if (!active || document.visibilityState !== "visible" || wakeLock) return;
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => {
          wakeLock = null;
          if (active && document.visibilityState === "visible") {
            void requestWakeLock();
          }
        });
      } catch {
        // Some TV browsers do not support or permit Screen Wake Lock.
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void requestWakeLock();
      else {
        const currentLock = wakeLock;
        wakeLock = null;
        if (currentLock) void currentLock.release().catch(() => undefined);
      }
    };

    void requestWakeLock();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      const currentLock = wakeLock;
      wakeLock = null;
      if (currentLock) void currentLock.release().catch(() => undefined);
    };
  }, [view, displayConnectedCode]);

  useEffect(() => {
    if (view !== "display" || !displayConnectedCode) return;
    let active = true;
    const refreshDisplay = async () => {
      try {
        const state = await getDisplayState(displayConnectedCode);
        if (active) {
          setDisplayState(state);
          setDisplayError(null);
        }
      } catch (error) {
        if (active) setDisplayError(error instanceof Error ? error.message : "Неуспешно зареждане на TV екрана.");
      }
    };
    void refreshDisplay();
    const pollId = window.setInterval(() => { void refreshDisplay(); }, 2000);
    return () => {
      active = false;
      window.clearInterval(pollId);
    };
  }, [view, displayConnectedCode]);

  useEffect(() => {
    const round = displayState?.round;
    if (view !== "display" || round?.status !== "revealed" || !round.song_artist || !round.song_title) {
      setDisplayCoverUrl(null);
      return;
    }

    let active = true;
    setDisplayCoverUrl(null);
    const params = new URLSearchParams({
      artist: round.song_artist,
      title: round.song_title,
      year: String(round.release_year ?? ""),
      cover: "1",
    });
    fetch(`/api/spotify/resolve?${params.toString()}`)
      .then(async (response) => {
        if (!response.ok) return null;
        const data = await response.json() as { cover_url?: string | null };
        return typeof data.cover_url === "string" && data.cover_url.startsWith("https://") ? data.cover_url : null;
      })
      .then((url) => { if (active) setDisplayCoverUrl(url); })
      .catch(() => { if (active) setDisplayCoverUrl(null); });

    return () => { active = false; };
  }, [view, displayState?.round?.round_number, displayState?.round?.status, displayState?.round?.song_artist, displayState?.round?.song_title, displayState?.round?.release_year]);

  useEffect(() => {
    let active = true;
    setAnswerSubmitted(false);
    setAnswerHydrated(false);
    setAnswerYear(2000);
    setAnswerYearInput("2000");
    setAnswerArtist("");
    setAnswerTitle("");
    setMyRoundAnswer(null);
    if (!room || !currentRound || room.role !== "player") {
      setAnswerHydrated(true);
      return;
    }
    getMyRoundAnswer(currentRound.round_id)
      .then((answer) => {
        if (!active) return;
        const key = `rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`;
        if (answer.submitted) {
          setAnswerSubmitted(true);
          setAnswerYear(answer.timeline_position ?? 2000);
          setAnswerYearInput(String(answer.timeline_position ?? 2000));
          setAnswerArtist(answer.guessed_artist ?? "");
          setAnswerTitle(answer.guessed_title ?? "");
          if (currentRound.status === "revealed") setMyRoundAnswer(answer);
          sessionStorage.removeItem(key);
        } else if (currentRound.status === "active") {
          const raw = sessionStorage.getItem(key);
          if (raw) {
            try {
              const draft = JSON.parse(raw) as { year?: number; artist?: string; title?: string };
              setAnswerYear(draft.year ?? 2000);
              setAnswerYearInput(String(draft.year ?? 2000));
              setAnswerArtist(draft.artist ?? "");
              setAnswerTitle(draft.title ?? "");
            } catch { sessionStorage.removeItem(key); }
          }
        }
        setAnswerHydrated(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setRoomError(error instanceof Error ? error.message : "Неуспешно възстановяване на отговора.");
        setAnswerHydrated(true);
      });
    return () => { active = false; };
  }, [currentRound?.round_id, currentRound?.status, room?.game_id, room?.player_id, room?.role, authUserId]);

  async function startGame() {
    if (!hostName.trim() || authStatus !== "ready") return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      if (availableSongCount === null || availableSongCount < roundCount) {
        throw new Error("Няма достатъчно песни за избраните настройки.");
      }
      const membership = await createGame(hostName, gameSettings);
      setRoom(membership);
      sessionStorage.setItem("rhythm-room", JSON.stringify(membership));
      setView("lobby");
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно създаване на стая.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function openDisplay() {
    const code = displayCode.trim().toLocaleUpperCase("bg-BG").replace(/\\s+/g, "");
    setDisplayEntryError(null);
    if (code.length < 4 || code.length > 32) {
      setDisplayEntryError("Въведи валидна дума за стаята.");
      return;
    }
    try {
      const state = await getDisplayState(code);
      setDisplayError(null);
      setDisplayState(state);
      const url = new URL(window.location.href);
      url.searchParams.set("display", code);
      window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      setDisplayConnectedCode(code);
      setView("display");
    } catch (error) {
      setDisplayEntryError(displayErrorMessage(error));
    }
  }

  async function handleJoinGame() {
    if (!hostName.trim() || authStatus !== "ready") return;
    setRoomBusy(true);
    setJoinError(null);
    try {
      const membership = await joinGame(roomCodeInput, hostName);
      setRoom(membership);
      sessionStorage.setItem("rhythm-room", JSON.stringify(membership));
      setView("lobby");
    } catch (error) {
      setJoinError(joinErrorMessage(error));
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleStartRoomGame() {
    if (!room || room.role !== "host" || roomBusy || roomStatus !== "waiting") return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      await startRoomGame(room.game_id);
      setRoomStatus("playing");
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно стартиране на играта.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleRevealRound() {
    if (!room || room.role !== "host" || !currentRound || currentRound.status !== "active" || roomBusy) return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      await revealCurrentRound(currentRound.round_id);
      setCurrentRound(await getCurrentRound(room.game_id));
      setRoomPlayers(await getRoomPlayers(room.game_id));
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно разкриване на рунда.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleNextRound() {
    if (!room || room.role !== "host" || !currentRound || currentRound.status !== "revealed" || roomBusy) return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      const next = await createNextRound(room.game_id);
      if (next.status === "finished") {
        setRoomStatus("finished");
        setCurrentRound(null);
      } else {
        setCurrentRound(next);
        setAnswerStatus({ submitted: 0, total: roomPlayers.length });
      }
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно създаване на следващия рунд.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleFinishGameEarly() {
    if (!room || room.role !== "host" || roomBusy || roomStatus !== "playing") return;
    if (!window.confirm("Сигурен ли си, че искаш да приключиш играта сега? Ако всички играчи са подали отговор за текущия рунд, той ще бъде зачетен. В противен случай ще бъде пропуснат.")) return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      await finishGameEarly(room.game_id);
      const [players, status] = await Promise.all([
        getRoomPlayers(room.game_id),
        getRoomStatus(room.game_id),
      ]);
      setRoomPlayers(players);
      setRoomStatus(status);
      setCurrentRound(null);
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно приключване на играта.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleSubmitRoundAnswer() {
    if (!room || room.role !== "player" || !currentRound || answerSubmitted || roomBusy) return;
    if (!answerArtist.trim() && !answerTitle.trim()) {
      setRoomError("Въведи поне изпълнител или заглавие.");
      return;
    }
    setRoomBusy(true);
    setRoomError(null);
    try {
      await submitRoundAnswer(currentRound.round_id, answerYear, answerArtist.trim(), answerTitle.trim());
      setAnswerSubmitted(true);
      sessionStorage.removeItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`);
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно изпращане на отговора.");
    } finally {
      setRoomBusy(false);
    }
  }

  async function handleCreateFirstRound() {
    if (!room || room.role !== "host" || roomBusy || roomStatus !== "playing" || currentRound) return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      const created = await createFirstRound(room.game_id);
      setCurrentRound(created);
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно създаване на първия рунд.");
    } finally {
      setRoomBusy(false);
    }
  }

  function leaveRoom() {
    sessionStorage.removeItem("rhythm-room");
    setRoom(null);
    setRoomPlayers([]);
    setCurrentRound(null);
    setAnswerSubmitted(false);
    setAnswerArtist("");
    setAnswerTitle("");
    setAnswerStatus(null);
    setRoomStatus("waiting");
    setRoomError(null);
    setRoomCodeInput("");
    setView("home");
  }
  function reset() { leaveRoom(); }

  return <div className={`app-shell${view === "display" ? " tv-app-shell" : ""}`}>
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><Music2 size={20}/></span><strong>РИТЪМ</strong><small>музикална игра</small></div>
      <div className="top-actions">{room && <span className="room-pill">СТАЯ <b>{room.room_code}</b></span>}{room && <button className="ghost small" onClick={reset}><RotateCcw size={14}/> Нова игра</button>}</div>
    </header>

    {currentRound?.ai_fallback && view === "lobby" && <div className="ai-fallback-banner" role="status">AI проверката временно не е налична — този рунд се оценява по стандартния алгоритъм.</div>}
    {view === "home" ? <main className="home-layout">
      <section className="hero">
        <div className="eyebrow"><Sparkles size={14}/> МУЗИКАЛНА ВЕЧЕР</div>
        <h1>Познай песента.<br/><em>Подреди времето.</em></h1>
        <p>Слушайте, спорете и вижте кой има най-добра музикална памет.</p>
        <label className="field home-name-field">Твоят прякор<input maxLength={24} value={hostName} onChange={e => setHostName(e.target.value)} placeholder="Напр. Мария" /></label>
        {!nicknameValid && <p className="error-note" role="alert">Моля, въведете прякор.</p>}
        {(availableSongCount === null || availableSongCount < roundCount) && <div className={availableSongCount !== null ? "catalogue-status catalogue-status-error" : "catalogue-status"} role="status">
          {availableSongCount === null
            ? settingsCountError ? "Не можем да проверим каталога. Създаването на стая е временно недостъпно." : "Проверяваме колко песни отговарят на настройките…"
            : `Налични са ${availableSongCount} песни, а са нужни ${roundCount}. Намали рундовете или разшири избора.`}
        </div>}
        <button className="primary big home-create-button" onClick={startGame} disabled={!nicknameValid || authStatus !== "ready" || roomBusy || availableSongCount === null || availableSongCount < roundCount}>{roomBusy ? "Създаване…" : "Създай стая"} <Play size={16}/></button>
        <div className="eyebrow home-join-heading" style={{ marginTop: 22 }}>ИЛИ СЕ ПРИСЪЕДИНИ</div>
        <label className="field home-join-field">Код на стаята<input maxLength={32} value={roomCodeInput} onChange={e => { setRoomCodeInput(e.target.value.toLocaleUpperCase("bg-BG").replace(/\s+/g, "")); setJoinError(null); }} placeholder="Напр. ПЕПЕРУДА" /></label>
        <button className="secondary home-join-button" onClick={handleJoinGame} disabled={!nicknameValid || authStatus !== "ready" || roomBusy || roomCodeInput.trim().length < 4}>Влез в стая</button>
        {joinError && <p className="error-note" role="alert">{joinError}</p>}
        <div className="eyebrow home-tv-heading" style={{ marginTop: 22 }}>TV DISPLAY</div>
        <label className="field home-tv-field">Код на стаята за големия екран<input maxLength={32} value={displayCode} onChange={e => { setDisplayCode(e.target.value.toLocaleUpperCase("bg-BG").replace(/\s+/g, "")); setDisplayEntryError(null); }} placeholder="Напр. ПЕПЕРУДА" /></label>
        <button className="secondary home-tv-button" onClick={openDisplay} disabled={authStatus !== "ready" || displayCode.trim().length < 4}>Отвори TV Display <Tv size={16}/></button>
        {displayEntryError && <p className="error-note" role="alert">{displayEntryError}</p>}
        {roomError && <p className="error-note" role="alert">{roomError}</p>}
        {authStatus !== "ready" && <p className="muted">Изчакай връзката със сървъра, преди да създадеш или да отвориш стая.</p>}
      </section>
      <section className="setup-card">
        <div className="eyebrow">НАСТРОЙКИ</div>
        <h2>Подгответе музикалната вечер</h2>
        <label className="setting-field">Брой рундове
          <select value={roundCount} onChange={(e) => setRoundCount(Number(e.target.value) as GameSettings["roundCount"])} disabled={roomBusy}>
            {[10, 15, 20, 30].map((count) => <option key={count} value={count}>{count} рунда</option>)}
          </select>
        </label>
        <div className="setting-group">
          <div className="setting-group-title">Десетилетия <span>Всички са избрани по подразбиране</span></div>
          <div className="choice-grid">
            {[{value:1970,label:"70-те"},{value:1980,label:"80-те"},{value:1990,label:"90-те"},{value:2000,label:"2000-те"},{value:2010,label:"2010-те"},{value:2020,label:"2020-те"}].map((decade) =>
              <label className="choice" key={decade.value}><input type="checkbox" checked={selectedDecades.length === 0 || selectedDecades.includes(decade.value)} onChange={() => toggleOption(selectedDecades, decade.value, decadeOptions, setSelectedDecades)}/><span>{decade.label}</span></label>
            )}
          </div>
        </div>
        <div className="setting-group">
          <div className="setting-group-title">Международни жанрове</div>
          <div className="choice-grid">
            {[{value:"pop",label:"Pop"},{value:"rock",label:"Rock"},{value:"dance_rnb",label:"Dance / R&B"},{value:"hiphop_rap",label:"Hip-hop / Rap"},{value:"disco",label:"Disco"},{value:"other",label:"Other"}].map((genre) =>
              <label className="choice" key={genre.value}><input type="checkbox" checked={selectedGenres.length === 0 || selectedGenres.includes(genre.value)} onChange={() => toggleOption(selectedGenres, genre.value, [...internationalGenreOptions, ...bulgarianGenreOptions], setSelectedGenres)}/><span>{genre.label}</span></label>
            )}
          </div>
        </div>
        <div className="setting-group">
          <div className="setting-group-title">Българска музика</div>
          <div className="choice-grid">
            {[{value:"bg_pop",label:"Български поп"},{value:"bg_rock",label:"Български рок"},{value:"bg_estrada",label:"Естрада"},{value:"bg_pop_folk",label:"Поп-фолк"},{value:"bg_folk",label:"Народна музика"},{value:"bg_other",label:"Други български"}].map((genre) =>
              <label className="choice" key={genre.value}><input type="checkbox" checked={selectedGenres.length === 0 || selectedGenres.includes(genre.value)} onChange={() => toggleOption(selectedGenres, genre.value, [...internationalGenreOptions, ...bulgarianGenreOptions], setSelectedGenres)}/><span>{genre.label}</span></label>
            )}
          </div>
        </div>

      </section>
      <div className="feature-row"><div><Crown/><b>Host</b><span>Управлява играта</span></div><div><Smartphone/><b>Player</b><span>Изпраща отговор</span></div><div><Tv/><b>TV Display</b><span>Показва класацията</span></div></div>
    </main> : view === "lobby" && room ? <main className={`home-layout lobby-layout ${room.role === "host" ? "lobby-host-layout" : "lobby-player-layout"}`}>
      <section className="hero">
        <div className="eyebrow"><Users size={14}/> ЧАКАЛНЯ</div>
        <h1>Стая <em>{room.room_code}</em></h1>
        <p>{roomStatus === "playing" ? "Играта е стартирана!" : room.role === "host" ? "Ти си водещият. Сподели кода с останалите играчи." : "Успешно се присъедини. Изчакай водещия да стартира играта."}</p>
        <div className="panel-card lobby-player-list">
          <div className="card-heading"><h2>Играчи в стаята</h2><span className="count-bubble">{roomPlayers.length}</span></div>
          {roomPlayers.map((p) => <div className="player-row" key={p.id}><span className="avatar">{p.nickname.slice(0,1)}</span><div className="player-meta"><b>{p.nickname}</b><span>{p.id === room.player_id ? "Ти" : "В стаята"}</span></div></div>)}
          {roomPlayers.length === 0 && <p className="muted">Зареждане на играчите…</p>}
          {roomError && <p className="error-note">{roomError}</p>}
        </div>
        {room.role === "host" && <section className="panel-card lobby-host-settings">
          <div className="eyebrow">НАСТРОЙКИ НА ВОДЕЩИЯ</div>
          <h2>Показване на песента</h2>
          <p className="microcopy">{hideHostSongDetails ? "Детайлите остават скрити за водещия през всички рундове. Играчите подават отговорите от своите устройства." : "Включи скриването преди да избереш първата песен, ако това устройство ще се използва само за управление."}</p>
          <button className="secondary" onClick={() => setHideHostSongDetails((hidden) => !hidden)} aria-pressed={hideHostSongDetails}>
            {hideHostSongDetails ? "Покажи детайлите на песента" : "Скрий детайлите на песента"}
          </button>
        </section>}
        {roomStatus === "finished" && <section className="panel-card lobby-final-ranking">
          <div className="eyebrow">КРАЙ НА ИГРАТА</div>
          <h2>Играта приключи!</h2>
          <p className="muted">Финално класиране</p>
          {[...roomPlayers].sort((a, b) => b.score - a.score).map((player, index) => <div className="leader-row" key={player.id}><span className="rank">#{index + 1}</span><b>{player.nickname}</b><span>{player.score} т.</span></div>)}
        </section>}
        {room.role === "host" && roomStatus === "waiting" && <button className="primary big" onClick={handleStartRoomGame} disabled={roomBusy}>
          {roomBusy ? "Стартиране…" : "Започни играта"} <Play size={16}/>
        </button>}
        {room.role === "host" && roomStatus === "playing" && !currentRound && <section className="panel-card lobby-first-round">
          <h2>Готови ли сте за първия рунд?</h2>
          <p className="muted">Ще бъде избрана песен от тестовия каталог. Само ти ще виждаш заглавието и изпълнителя.</p>
          <button className="primary big" onClick={handleCreateFirstRound} disabled={roomBusy}>
            {roomBusy ? "Подготовка…" : "Избери първа песен"} <Play size={16}/>
          </button>
        </section>}
        {room.role === "host" && currentRound && <section className="panel-card lobby-round-card">
          <div className="eyebrow">РУНД {currentRound.round_number} · УПРАВЛЕНИЕ НА РУНДА</div>
          {hideHostSongDetails ? <>
            <h2>Детайлите на песента са скрити</h2>
            <p className="microcopy">Можеш да пуснеш песента, без заглавието и изпълнителят да се показват тук.</p>
            {currentRound.spotify_url && <a className="spotify-link" href={spotifyPlayHref(currentRound)} target="_blank" rel="noreferrer" onClick={() => {
              void markRoundSpotifyOpened(currentRound.round_id)
                .then(() => setCurrentRound((round) => round?.round_id === currentRound.round_id ? { ...round, spotify_opened_at: round.spotify_opened_at ?? new Date().toISOString() } : round))
                .catch((error: unknown) => setRoomError(error instanceof Error ? error.message : "Неуспешно отбелязване на отварянето в Spotify."));
            }}>Пусни песента в Spotify ↗</a>}
            <p className="microcopy">Имай предвид, че Spotify може да покаже заглавието при отваряне на резултатите.</p>
          </> : <>
            <h2>{currentRound.song_title}</h2>
            <p>{currentRound.song_artist}{currentRound.release_year ? ` · ${currentRound.release_year}` : ""}</p>
            {currentRound.spotify_url && <a className="spotify-link" href={spotifyPlayHref(currentRound)} target="_blank" rel="noreferrer" onClick={() => {
              void markRoundSpotifyOpened(currentRound.round_id)
                .then(() => setCurrentRound((round) => round?.round_id === currentRound.round_id ? { ...round, spotify_opened_at: round.spotify_opened_at ?? new Date().toISOString() } : round))
                .catch((error: unknown) => setRoomError(error instanceof Error ? error.message : "Неуспешно отбелязване на отварянето в Spotify."));
            }}>Пусни песента в Spotify ↗</a>}
            <p className="microcopy">Пусни песента ръчно от Spotify. Играчите не получават тази информация преди разкриването.</p>
          </>}
          <div className="round-actions">
            {currentRound.status === "active" ? (
              <button className="primary big round-action-reveal" onClick={handleRevealRound} disabled={roomBusy}>
                {roomBusy ? "Разкриване…" : "Разкрий песента"} <Check size={16}/>
              </button>
            ) : (
              <button className="secondary big round-action-complete" disabled aria-label="Песента вече е разкрита">
                <Check size={16}/> Песента е разкрита
              </button>
            )}
            {currentRound.status === "active" ? (
              <button className="secondary big round-action-next" disabled aria-disabled="true">
                Следващ рунд <Play size={16}/>
              </button>
            ) : (
              <>
                {!currentRound.spotify_opened_at && <p className="microcopy round-action-hint">Първо отвори песента в Spotify, за да отключиш следващия рунд.</p>}
                {currentRound.spotify_opened_at && <p className="success-note round-action-hint">Песента е отворена в Spotify. Можеш да продължиш.</p>}
                <button className="primary big round-action-next" onClick={handleNextRound} disabled={roomBusy || !currentRound.spotify_opened_at}>
                  {roomBusy ? "Подготовка…" : "Следващ рунд"} <Play size={16}/>
                </button>
              </>
            )}
          </div>
          {roomError && <p className="error-note">{roomError}</p>}
        </section>}
        {room.role === "host" && roomStatus === "playing" && <section className="panel-card early-finish-card lobby-early-finish">
          <div className="eyebrow">УПРАВЛЕНИЕ НА ИГРАТА</div>
          <h2>Искате ли да приключите по-рано?</h2>
          <p className="microcopy">Всички завършени рундове се запазват. Текущият се зачита само ако всички играчи вече са подали отговор.</p>
          <button className="secondary big early-finish-button" onClick={handleFinishGameEarly} disabled={roomBusy}>
            <Flag size={16}/> {roomBusy ? "Приключване…" : "Приключи играта"}
          </button>
          {roomError && <p className="error-note">{roomError}</p>}
        </section>}
        {room.role === "host" && currentRound && <section className="panel-card answer-progress lobby-answer-progress">
          <div className="eyebrow">ОТГОВОРИ</div>
          <h2>{answerStatus ? `${answerStatus.submitted} от ${answerStatus.total} играчи` : "Проверка на отговорите…"}</h2>
          <p className="muted">Статусът се обновява автоматично, докато играчите заключват отговорите.</p>
          {currentRound.status === "active" && <div className="round-player-status-list">
            {roundPlayerStatuses.map((player) => <div className="round-player-status" key={player.player_id}>
              <b>{player.nickname}</b>
              <span className={player.submitted ? "status ready" : "status pending"}>{player.submitted ? "Отговорил" : "Мисли"}</span>
            </div>)}
          </div>}
        </section>}
        {room.role === "player" && roomStatus === "finished" && <section className="panel-card lobby-final-ranking">
          <div className="eyebrow">КРАЙ НА ИГРАТА</div>
          <h2>Финално класиране</h2>
          {[...roomPlayers].sort((a, b) => b.score - a.score).map((player, index) => <div className="leader-row" key={player.id}><span className="rank">#{index + 1}</span><b>{player.nickname}{player.id === room.player_id ? " · ти" : ""}</b><span>{player.score} т.</span></div>)}
        </section>}
        {room.role === "player" && (roomStatus as string) !== "finished" && currentRound && currentRound.status === "revealed" && <section className="panel-card answer-card lobby-round-result-card">
          <div className="eyebrow">РУНД {currentRound.round_number} · РЕЗУЛТАТ</div>
          <div className="mystery"><div className="eyebrow">ВЕРНИЯТ ОТГОВОР</div><h2>{currentRound.song_title}</h2><p>{currentRound.song_artist}</p><strong>{currentRound.release_year}</strong></div>
          <div className="round-result">
            <div className="round-result-heading"><div><div className="eyebrow">ТВОЯТ РЕЗУЛТАТ</div><h2>{myRoundAnswer ? `+${myRoundAnswer.score ?? 0} точки` : "0 точки"}</h2>
                {myRoundAnswer?.response_time_seconds != null && <div className="round-result-time">⏱ {formatDuration(myRoundAnswer.response_time_seconds)}</div>}</div><span className="round-result-total">/ 15</span></div>
            {myRoundAnswer?.submitted ? <>
              <div className="score-line"><span>Година · {myRoundAnswer.timeline_position ?? "—"} (±5 г.)</span><b>+{(myRoundAnswer.year_points ?? 0)}</b></div>
              <div className="score-line"><span>Изпълнител · {myRoundAnswer.guessed_artist || "—"}</span><b>+{myRoundAnswer.artist_points ?? 0}</b></div>
              <div className="score-line"><span>Заглавие · {myRoundAnswer.guessed_title || "—"}</span><b>+{myRoundAnswer.title_points ?? 0}</b></div>
            </> : <p className="muted">{answerHydrated ? "Не е намерен изпратен отговор за този рунд." : "Зареждаме резултата ти…"}</p>}
          </div>
          {roomStatus !== "finished" && <div className="round-result">
            <div className="eyebrow">ТЕКУЩО КЛАСИРАНЕ</div>
            {[...roomPlayers].sort((a, b) => b.score - a.score).map((player, index) => <div className="leader-row" key={player.id}><span className="rank">#{index + 1}</span><b>{player.nickname}{player.id === room.player_id ? " · ти" : ""}</b><span>{player.score} т.</span></div>)}
          </div>}
          {roomStatus !== "finished" && <p className="muted">Класирането се обновява автоматично. Изчакай водещия да започне следващия рунд.</p>}
          {roomError && <p className="error-note">{roomError}</p>}
        </section>}
        {room.role === "player" && currentRound && currentRound.status === "active" && <section className="panel-card answer-card player-active-answer-card lobby-active-answer">
          <div className="player-answer-topline">
            <div className="eyebrow">РУНД {currentRound.round_number}</div>
            <span className="player-answer-prompt"><span className="equalizer">▂ ▅ ▇ ▅ ▂</span> Слушай внимателно</span>
          </div>
          <label className="field">Година на издаване <strong>{answerYear}</strong>
            <div className="answer-year-controls">
              <input type="range" min="1950" max="2026" step="1" value={answerYear} onChange={e => {
                const year = Number(e.target.value);
                setAnswerYear(year);
                setAnswerYearInput(String(year));
                sessionStorage.setItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`, JSON.stringify({ year, artist: answerArtist, title: answerTitle }));
              }} disabled={answerSubmitted}/>
              <input className="answer-year-number" type="number" inputMode="numeric" min="1950" max="2026" step="1" aria-label="Година на издаване" value={answerYearInput} onChange={e => {
                const value = e.target.value;
                setAnswerYearInput(value);
                const year = Number(value);
                if (/^\\d{4}$/.test(value) && year >= 1950 && year <= 2026) {
                  setAnswerYear(year);
                  sessionStorage.setItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`, JSON.stringify({ year, artist: answerArtist, title: answerTitle }));
                }
              }} onBlur={() => {
                const parsed = Number(answerYearInput);
                const year = Number.isFinite(parsed) && parsed >= 1950 && parsed <= 2026 ? Math.round(parsed) : answerYear;
                setAnswerYear(year);
                setAnswerYearInput(String(year));
                sessionStorage.setItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`, JSON.stringify({ year, artist: answerArtist, title: answerTitle }));
              }} disabled={answerSubmitted}/>
            </div>
          </label>
          <label className="field">Изпълнител<input value={answerArtist} onChange={e => {
              const artist = e.target.value;
              setAnswerArtist(artist);
              sessionStorage.setItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`, JSON.stringify({ year: answerYear, artist, title: answerTitle }));
            }} placeholder="Кой изпълнява песента?" disabled={answerSubmitted}/></label>
          <label className="field">Заглавие<input value={answerTitle} onChange={e => {
              const title = e.target.value;
              setAnswerTitle(title);
              sessionStorage.setItem(`rhythm-answer-draft:${authUserId}:${room.game_id}:${room.player_id}:${currentRound.round_id}`, JSON.stringify({ year: answerYear, artist: answerArtist, title }));
            }} placeholder="Как се казва песента?" disabled={answerSubmitted}/></label>
          <details className="player-round-status-details">
            <summary><span>{roundPlayerStatuses.filter((player) => player.submitted).length} от {roundPlayerStatuses.length} отговорили</span><span className="player-round-status-hint">Статус на играчите</span></summary>
            <div className="round-player-status-list player-round-status-list">
              {roundPlayerStatuses.map((player) => <div className="round-player-status" key={player.player_id}>
                <b>{player.nickname}{player.player_id === room.player_id ? " · ти" : ""}</b>
                <span className={player.submitted ? "status ready" : "status pending"}>{player.submitted ? "Отговорил" : "Мисли"}</span>
              </div>)}
            </div>
          </details>
          <div className="player-answer-submit-dock">
            <button className="primary submit" onClick={handleSubmitRoundAnswer} disabled={answerSubmitted || roomBusy || !answerHydrated}>
              <Check size={16}/> {roomBusy ? "Изпращане…" : "Заключи отговора"}
            </button>
            {answerSubmitted && <p className="success-note">Отговорът е заключен. Изчакай водещия да разкрие песента.</p>}
            {roomError && <p className="error-note">{roomError}</p>}
          </div>
        </section>}
        {room.role === "player" && !currentRound && <p className="microcopy">{roomStatus !== "playing" ? "Бутонът за старт е достъпен само за водещия." : "Играта е стартирана. Изчакваме водещия да избере песен…"}</p>}
        <button className="secondary" onClick={leaveRoom}>Напусни стаята</button>
        <p className="microcopy">Списъкът се обновява автоматично, когато някой се присъедини.</p>
      </section>
    </main> : view === "display" ? <main className="game-layout tv-layout">
      <section className="main-panel">
        <div className="page-title">
          <div><div className="eyebrow">TV DISPLAY · СТАЯ {displayConnectedCode}</div><h1>Голям екран</h1></div>
          <button className="secondary" onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.delete("display");
            window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
            setDisplayConnectedCode("");
            setDisplayState(null);
            setDisplayError(null);
            setView("home");
          }}>Изход</button>
        </div>
        {displayError && <p className="error-note">{displayError}</p>}
        {!displayState && !displayError && <p className="muted">Свързване със стаята…</p>}
        {displayState && <section className="display-screen">
          <div className="display-header"><b>РИТЪМ</b><span>СТАЯ {displayState.room_code} · {displayState.round ? `РУНД ${displayState.round.round_number}` : displayState.game_status === "waiting" ? "ЧАКАЛНЯ" : "КРАЙ НА ИГРАТА"}</span></div>
          <div className="display-center">
            {displayState.round?.status === "revealed" ? <>
              {displayCoverUrl && <img className="display-cover" src={displayCoverUrl} alt={`Обложка на ${displayState.round.song_title}`} />}
              <h1>{displayState.round.song_title}</h1>
              <h2>{displayState.round.song_artist}</h2>
              <div className="year-reveal">{displayState.round.release_year}</div>
            </> : displayState.game_status === "finished" ? <>
              <h1>Играта приключи!</h1><p>Вижте финалното класиране.</p>
            </> : displayState.round ? <>
              <h1>Познай песента</h1><p>Слушайте внимателно — отговорът ще се появи след разкриването.</p>
            </> : <>
              <h1>Очакваме началото</h1><p>Класацията ще се появи, когато играчите се присъединят.</p>
            </>}
          </div>
          <div className="tv-scoreboard">
            <h3>ТОЧКИ ПО РУНДОВЕ</h3>
            {displayState.players.length === 0 ? <p className="muted">Все още няма играчи.</p> : <>
              <div className="tv-score-grid tv-score-head" style={{ gridTemplateColumns: `minmax(180px, 2fr) repeat(${Math.max(displayState.rounds.length, 1)}, minmax(0, .8fr)) minmax(90px, 1fr)` }}>
                <span>ИГРАЧ</span>
                {displayState.rounds.map(r => <span key={r.round_number}>Р{r.round_number}</span>)}
                <span>ОБЩО</span>
              </div>
              {displayState.players.map((p, i) => <div className="tv-score-grid tv-score-row" key={p.id} style={{ gridTemplateColumns: `minmax(180px, 2fr) repeat(${Math.max(displayState.rounds.length, 1)}, minmax(0, .8fr)) minmax(90px, 1fr)` }}>
                <div className="tv-player-cell">
                  <div className="tv-player-name"><span className="tv-score-rank">#{i + 1}</span> {p.nickname}<small className={`tv-player-status ${p.submitted ? "submitted" : "waiting"}`}>{displayState.round?.status === "active" ? (p.submitted ? "Отговорил" : "Мисли") : ""}</small></div>
                  {displayState.round?.status === "revealed" && <div className="tv-player-answer">{p.current_round_answer ? <>Изп.: {p.current_round_answer.artist || "—"} · Песен: {p.current_round_answer.title || "—"} · Година: {p.current_round_answer.year ?? "—"}</> : "Не е подаден отговор"}</div>}
                </div>
                {displayState.rounds.map(r => {
                  const roundScore = p.round_scores.find(s => s.round_number === r.round_number);
                  return <span className="tv-round-score" key={r.round_number}><b>{roundScore?.score ?? 0}</b>{roundScore?.response_time_seconds != null && <small>{formatDuration(roundScore.response_time_seconds)}</small>}</span>;
                })}
                <strong>{p.score}</strong>
              </div>)}
            </>}
          </div>
        </section>}
      </section>
    </main> : null}
    <footer><span>РИТЪМ · ПРОТОТИП 0.1</span><span>{authStatus === "error" ? authError : "Създадено за музикални вечери ♫"}</span></footer>
  </div>;
}