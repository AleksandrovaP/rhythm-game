import { useEffect, useState } from "react";
import { getOrCreateAnonymousSession } from "./lib/auth";
import { createFirstRound, createGame, createNextRound, getCurrentRound, getRoomPlayersSpotify, getRoomStatus, getRoundAnswerStatusSpotify, getMyRoundAnswerSpotify, joinGame, revealCurrentRoundSpotify, startGame as startRoomGame, submitRoundAnswerSpotify, subscribeToRoomPlayers, getSongCatalog, type CurrentRound, type RoomMembership, type RoomPlayer, type SongCatalogEntry, getDisplayState, type DisplayState } from "./lib/games";
import { Music2, Crown, Tv, Smartphone, Users, Play, RotateCcw, Check, Sparkles } from "lucide-react";

export default function App() {
  const [view, setView] = useState<"home" | "lobby" | "display">(() => {
    try { return sessionStorage.getItem("rhythm-room") ? "lobby" : "home"; } catch { return "home"; }
  });
  const [authStatus, setAuthStatus] = useState<"loading" | "ready" | "error">("loading");
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomMembership | null>(() => {
    try {
      const saved = sessionStorage.getItem("rhythm-room");
      return saved ? JSON.parse(saved) as RoomMembership : null;
    } catch { return null; }
  });
  const [roomPlayers, setRoomPlayers] = useState<RoomPlayer[]>([]);
  const [currentRound, setCurrentRound] = useState<CurrentRound | null>(null);
  const [roomStatus, setRoomStatus] = useState<"waiting" | "playing" | "finished">("waiting");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [roomError, setRoomError] = useState<string | null>(null);
  const [roomBusy, setRoomBusy] = useState(false);
  const [answerYear, setAnswerYear] = useState(2000);
  const [answerArtist, setAnswerArtist] = useState("");
  const [answerTitle, setAnswerTitle] = useState("");
  const [answerSubmitted, setAnswerSubmitted] = useState(false);
  const [answerHydrated, setAnswerHydrated] = useState(false);
  const [answerStatus, setAnswerStatus] = useState<{ submitted: number; total: number } | null>(null);
  const [displayCode, setDisplayCode] = useState("");
  const [displayConnectedCode, setDisplayConnectedCode] = useState("");
  const [displayState, setDisplayState] = useState<DisplayState | null>(null);
  const [displayError, setDisplayError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getOrCreateAnonymousSession()
      .then((user) => {
        if (!active) return;
        setAuthUserId(user.id);
        setAuthStatus("ready");
        const savedRoom = (() => { try { const raw = sessionStorage.getItem("rhythm-room"); return raw ? JSON.parse(raw) as RoomMembership : null; } catch { return null; } })();
        if (savedRoom) setRoom(savedRoom);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthError(error instanceof Error ? error.message : "Неуспешна връзка със Supabase.");
        setAuthStatus("error");
      });
    return () => { active = false; };
  }, []);
  const [hostName, setHostName] = useState("Мария");
  const [hideHostSongDetails] = useState(true);
  const [songCatalog, setSongCatalog] = useState<SongCatalogEntry[]>([]);
  const [songSearch, setSongSearch] = useState("");
  const [selectedSongId, setSelectedSongId] = useState("");

  useEffect(() => {
    if (!room) return;
    let active = true;
    const refresh = async () => {
      try {
        const [list, status, activeRound] = await Promise.all([
          getRoomPlayersSpotify(room.game_id),
          getRoomStatus(room.game_id),
          getCurrentRound(room.game_id),
        ]);
        if (active) {
          setRoomPlayers(list);
          setRoomStatus(status);
          setCurrentRound(activeRound);
          if (room.role === "host" && activeRound) {
            try {
              setAnswerStatus(await getRoundAnswerStatusSpotify(activeRound.round_id));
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

  useEffect(() => {
    if (!room || room.role !== "host") return;
    let active = true;
    getSongCatalog()
      .then((songs) => { if (active) setSongCatalog(songs); })
      .catch((error: unknown) => { if (active) setRoomError(error instanceof Error ? error.message : "Неуспешно зареждане на каталога."); });
    return () => { active = false; };
  }, [room]);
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
    let active = true;
    setAnswerSubmitted(false);
    setAnswerHydrated(false);
    setAnswerYear(2000);
    setAnswerArtist("");
    setAnswerTitle("");
    if (!room || !currentRound || currentRound.status !== "active") {
      setAnswerHydrated(true);
      return;
    }
    getMyRoundAnswerSpotify(currentRound.round_id)
      .then((answer) => {
        if (!active) return;
        if (answer.submitted) {
          setAnswerSubmitted(true);
      sessionStorage.removeItem(`rhythm-draft-${currentRound.round_id}`);
          setAnswerYear(answer.timeline_position ?? 2000);
          setAnswerArtist(answer.guessed_artist ?? "");
          setAnswerTitle(answer.guessed_title ?? "");
          sessionStorage.removeItem(`rhythm-draft-${currentRound.round_id}`);
        } else {
          const draft = sessionStorage.getItem(`rhythm-draft-${currentRound.round_id}`);
          if (draft) {
            const saved = JSON.parse(draft) as { year?: number; artist?: string; title?: string };
            setAnswerYear(saved.year ?? 2000);
            setAnswerArtist(saved.artist ?? "");
            setAnswerTitle(saved.title ?? "");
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
  }, [currentRound?.round_id, room?.player_id]);

  async function startGame() {
    if (authStatus !== "ready") return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      const membership = await createGame(hostName);
      setRoom(membership);
      sessionStorage.setItem("rhythm-room", JSON.stringify(membership));
      setView("lobby");
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно създаване на стая.");
    } finally {
      setRoomBusy(false);
    }
  }

  function openDisplay() {
    const code = displayCode.trim().toUpperCase();
    if (code.length !== 6) {
      setDisplayError("Въведи валиден 6-символен код на стаята.");
      return;
    }
    setDisplayError(null);
    setDisplayState(null);
    setDisplayConnectedCode(code);
    setView("display");
  }

  async function handleJoinGame() {
    if (authStatus !== "ready") return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      const membership = await joinGame(roomCodeInput, hostName);
      setRoom(membership);
      sessionStorage.setItem("rhythm-room", JSON.stringify(membership));
      setView("lobby");
    } catch (error) {
      setRoomError(error instanceof Error ? error.message : "Неуспешно присъединяване към стаята.");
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
    if (!room || room.role !== "host" || !currentRound || currentRound.status !== "active" || !selectedSongId || roomBusy) return;
    setRoomBusy(true);
    setRoomError(null);
    try {
      await revealCurrentRoundSpotify(currentRound.round_id, selectedSongId);
      setSelectedSongId("");
      setSongSearch("");
      setCurrentRound(await getCurrentRound(room.game_id));
      setRoomPlayers(await getRoomPlayersSpotify(room.game_id));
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

  async function handleSubmitRoundAnswer() {
    if (!room || !currentRound || answerSubmitted || roomBusy) return;
    if (!answerArtist.trim() && !answerTitle.trim()) {
      setRoomError("Въведи поне изпълнител или заглавие.");
      return;
    }
    setRoomBusy(true);
    setRoomError(null);
    try {
      await submitRoundAnswerSpotify(currentRound.round_id, answerYear, answerArtist.trim(), answerTitle.trim());
      setAnswerSubmitted(true);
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

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><Music2 size={20}/></span><strong>РИТЪМ</strong><small>музикална игра</small></div>
      <div className="top-actions">{room ? <span className="room-pill">СТАЯ <b>{room.room_code}</b></span> : <span className="room-pill">НЯМА АКТИВНА СТАЯ</span>}<span className="room-pill" title={authError ?? (authUserId ? `Потребител: ${authUserId}` : "Свързване със Supabase")}><b>{authStatus === "loading" ? "Свързване…" : authStatus === "ready" ? `Свързано · ${authUserId?.slice(0, 8)}` : "Грешка във връзката"}</b></span><button className="ghost small" onClick={reset}><RotateCcw size={14}/> Нова игра</button></div>
    </header>

    {view === "home" ? <main className="home-layout">
      <section className="hero">
        <div className="eyebrow"><Sparkles size={14}/> МУЗИКАЛНА ВЕЧЕР</div>
        <h1>Познай песента.<br/><em>Подреди времето.</em></h1>
        <p>Слушайте, спорете и вижте кой има най-добра музикална памет.</p>
        <label className="field">Твоят прякор<input maxLength={24} value={hostName} onChange={e => setHostName(e.target.value)} /></label>
        <button className="primary big" onClick={startGame} disabled={authStatus !== "ready" || roomBusy}>{roomBusy ? "Създаване…" : "Създай стая"} <Play size={16}/></button>
        <div className="eyebrow" style={{ marginTop: 22 }}>ИЛИ СЕ ПРИСЪЕДИНИ</div>
        <label className="field">Код на стаята<input maxLength={6} value={roomCodeInput} onChange={e => setRoomCodeInput(e.target.value.toUpperCase())} placeholder="Напр. A1B2C3" /></label>
        <button className="secondary" onClick={handleJoinGame} disabled={authStatus !== "ready" || roomBusy || roomCodeInput.trim().length !== 6}>Влез в стая</button>
        <div className="eyebrow" style={{ marginTop: 22 }}>TV DISPLAY</div>
        <label className="field">Код на стаята за големия екран<input maxLength={6} value={displayCode} onChange={e => setDisplayCode(e.target.value.toUpperCase())} placeholder="Напр. A1B2C3" /></label>
        <button className="secondary" onClick={openDisplay} disabled={authStatus !== "ready" || displayCode.trim().length !== 6}>Отвори TV Display <Tv size={16}/></button>
        {displayError && <p className="error-note">{displayError}</p>}
        {roomError && <p className="error-note">{roomError}</p>}
        {authStatus !== "ready" && <p className="muted">Изчакай връзката със сървъра, преди да създадеш или да отвориш стая.</p>}
      </section>
      <section className="setup-card">
        <div className="eyebrow">НАСТРОЙКИ</div><h2>Подгответе музикалната вечер</h2>
        <div className="setting-grid"><div><b>Песни</b><span>15 рунда</span></div><div><b>Език</b><span>Български и чуждестранни</span></div><div><b>Жанр</b><span>Всички</span></div><div><b>Трудност</b><span>Смесена</span></div></div>
        <p className="muted">Настройките са демонстрационни в тази версия.</p>
      </section>
      <div className="feature-row"><div><Crown/><b>Host</b><span>Управлява играта</span></div><div><Smartphone/><b>Player</b><span>Изпраща отговор</span></div><div><Tv/><b>TV Display</b><span>Показва класацията</span></div></div>
    </main> : view === "lobby" && room ? <main className="home-layout">
      <section className="hero">
        <div className="eyebrow"><Users size={14}/> ЧАКАЛНЯ</div>
        <h1>Стая <em>{room.room_code}</em></h1>
        <p>{roomStatus === "playing" ? "Играта е стартирана!" : room.role === "host" ? "Ти си водещият. Сподели кода с останалите играчи." : "Успешно се присъедини. Изчакай водещия да стартира играта."}</p>
        <div className="panel-card">
          <div className="card-heading"><h2>Играчи в стаята</h2><span className="count-bubble">{roomPlayers.length}</span></div>
          {roomPlayers.map((p) => <div className="player-row" key={p.id}><span className="avatar">{p.nickname.slice(0,1)}</span><div className="player-meta"><b>{p.nickname}</b><span>{p.id === room.player_id ? "Ти" : "В стаята"}</span></div></div>)}
          {roomPlayers.length === 0 && <p className="muted">Зареждане на играчите…</p>}
          {roomError && <p className="error-note">{roomError}</p>}
        </div>
        {room.role === "host" && <section className="panel-card">
          <div className="eyebrow">SPOTIFY · СЛЯП РЕЖИМ</div>
          <h2>И водещият играе</h2>
          <p className="microcopy">Не е необходим предварително създаден плейлист. Засега Spotify се стартира отделно на допълнителния телефон. След като всички заключат отговорите, избери чутата песен от каталога.</p>
          <p className="microcopy">Забележка: автоматичното изпращане и възпроизвеждане на произволна песен в Spotify не е реализирано.</p>
        </section>}
        {roomStatus === "finished" && <section className="panel-card">
          <div className="eyebrow">КРАЙ НА ИГРАТА</div>
          <h2>Браво! Всички налични песни са изиграни.</h2>
          <p className="muted">Финално класиране</p>
          {[...roomPlayers].sort((a, b) => b.score - a.score).map((player, index) => <div className="leader-row" key={player.id}><span className="rank">#{index + 1}</span><b>{player.nickname}</b><span>{player.score} т.</span></div>)}
        </section>}
        {room.role === "host" && roomStatus === "waiting" && <button className="primary big" onClick={handleStartRoomGame} disabled={roomBusy}>
          {roomBusy ? "Стартиране…" : "Започни играта"} <Play size={16}/>
        </button>}
        {room.role === "host" && roomStatus === "playing" && !currentRound && <section className="panel-card">
          <h2>Готови ли сте за първия рунд?</h2>
          <p className="muted">Ще започне рундът. Не гледай допълнителния телефон, докато всички не заключат отговорите си.</p>
          <button className="primary big" onClick={handleCreateFirstRound} disabled={roomBusy}>
            {roomBusy ? "Подготовка…" : "Избери първа песен"} <Play size={16}/>
          </button>
        </section>}
        {room.role === "host" && currentRound && <section className="panel-card">
          <div className="eyebrow">РУНД {currentRound.round_number} · УПРАВЛЕНИЕ НА РУНДА</div>
          {hideHostSongDetails && currentRound.status === "active" ? <>
            <h2>Детайлите на песента са скрити</h2>
            <p className="microcopy">Можеш да управляваш рунда от това устройство. Участниците подават отговорите от своите устройства.</p>
          </> : <>
            <h2>{currentRound.song_title}</h2>
            <p>{currentRound.song_artist}{currentRound.release_year ? ` · ${currentRound.release_year}` : ""}</p>
            {currentRound.spotify_url && <a className="spotify-link" href={currentRound.spotify_url} target="_blank" rel="noreferrer">Отвори търсене в Spotify ↗</a>}
            <p className="microcopy">Пусни песента ръчно от Spotify. Играчите не получават тази информация преди разкриването.</p>
          </>}
          {currentRound.status === "active" && <>
            <p className="microcopy">{answerStatus && answerStatus.submitted < answerStatus.total ? `Изчакай всички да заключат отговорите си: ${answerStatus.submitted}/${answerStatus.total}.` : "Всички отговори са заключени. Потърси песента, която се възпроизвежда в Spotify."}</p>
            {answerStatus && answerStatus.submitted === answerStatus.total && <>
              <label className="field">Намери песента в каталога
                <input value={songSearch} onChange={e => { setSongSearch(e.target.value); setSelectedSongId(""); }} placeholder="Заглавие или изпълнител…" />
              </label>
              <div className="song-search-results">
                {songCatalog.filter(song => {
                  const q = songSearch.trim().toLocaleLowerCase();
                  return q.length > 0 && `${song.title} ${song.artist}`.toLocaleLowerCase().includes(q);
                }).slice(0, 8).map(song => <button type="button" className={selectedSongId === song.id ? "secondary selected" : "secondary"} key={song.id} onClick={() => setSelectedSongId(song.id)}>
                  {song.title} — {song.artist}{song.release_year ? ` · ${song.release_year}` : ""}
                </button>)}
              </div>
              {selectedSongId && <p className="success-note">Избрана песен: {songCatalog.find(song => song.id === selectedSongId)?.title}</p>}
              <button className="primary big" onClick={handleRevealRound} disabled={roomBusy || !selectedSongId}>{roomBusy ? "Проверка…" : "Потвърди песента и разкрий"} <Check size={16}/></button>
            </>}
          </>}
          {currentRound.status === "revealed" && <button className="primary big" onClick={handleNextRound} disabled={roomBusy}>{roomBusy ? "Подготовка…" : "Следващ рунд"} <Play size={16}/></button>}
          {roomError && <p className="error-note">{roomError}</p>}
        </section>}
        {room.role === "host" && currentRound && <section className="panel-card answer-progress">
          <div className="eyebrow">ОТГОВОРИ</div>
          <h2>{answerStatus ? `${answerStatus.submitted} от ${answerStatus.total} участници` : "Проверка на отговорите…"}</h2>
          <p className="muted">Броят се обновява автоматично, докато играчите заключват отговорите.</p>
        </section>}
        {(room.role === "player" || room.role === "host") && currentRound && currentRound.status === "revealed" && <section className="panel-card answer-card">
          <div className="eyebrow">РУНД {currentRound.round_number} · РАЗКРИТ</div>
          <div className="mystery"><div className="eyebrow">ПЕСЕНТА БЕШЕ</div><h2>{currentRound.song_title}</h2><p>{currentRound.song_artist}</p><strong>{currentRound.release_year}</strong></div>
          <p className="muted">Изчакай водещия да започне следващия рунд.</p>
        </section>}
        {(room.role === "player" || room.role === "host") && currentRound && currentRound.status === "active" && <section className="panel-card answer-card">
          <div className="eyebrow">РУНД {currentRound.round_number}</div>
          <div className="mystery"><div className="equalizer">▂ ▅ ▇ ▅ ▂</div><div className="eyebrow">КОЯ Е ПЕСЕНТА?</div><h2>Слушай внимателно…</h2><p>Постави песента на времевата линия и попълни каквото знаеш.</p></div>
          <label className="field">Година на издаване <strong>{answerYear}</strong>
            <input type="range" min="1950" max="2026" step="1" value={answerYear} onChange={e => { const year = Number(e.target.value); setAnswerYear(year); sessionStorage.setItem(`rhythm-draft-${currentRound.round_id}`, JSON.stringify({ year, artist: answerArtist, title: answerTitle })); }} disabled={answerSubmitted}/>
          </label>
          <label className="field">Изпълнител<input value={answerArtist} onChange={e => { const artist = e.target.value; setAnswerArtist(artist); sessionStorage.setItem(`rhythm-draft-${currentRound.round_id}`, JSON.stringify({ year: answerYear, artist, title: answerTitle })); }} placeholder="Кой изпълнява песента?" disabled={answerSubmitted}/></label>
          <label className="field">Заглавие<input value={answerTitle} onChange={e => { const title = e.target.value; setAnswerTitle(title); sessionStorage.setItem(`rhythm-draft-${currentRound.round_id}`, JSON.stringify({ year: answerYear, artist: answerArtist, title })); }} placeholder="Как се казва песента?" disabled={answerSubmitted}/></label>
          <button className="primary submit" onClick={handleSubmitRoundAnswer} disabled={answerSubmitted || roomBusy || !answerHydrated}>
            <Check size={16}/> {roomBusy ? "Изпращане…" : "Заключи отговора"}
          </button>
          {answerSubmitted && <p className="success-note">Отговорът е заключен. Изчакай всички да приключат.</p>}
          {roomError && <p className="error-note">{roomError}</p>}
        </section>}
        {room.role === "player" && !currentRound && <p className="microcopy">{roomStatus !== "playing" ? "Бутонът за старт е достъпен само за водещия." : "Играта е стартирана. Изчакваме водещия да избере песен…"}</p>}
        <button className="secondary" onClick={leaveRoom}>Напусни стаята</button>
        <p className="microcopy">Списъкът се обновява автоматично, когато някой се присъедини.</p>
      </section>
    </main> : view === "display" ? <main className="game-layout tv-layout">
      <section className="main-panel">
        <div className="page-title">
          <div><div className="eyebrow">TV DISPLAY · СТАЯ {displayConnectedCode}</div><h1>Голям екран</h1></div>
          <button className="secondary" onClick={() => { setDisplayConnectedCode(""); setDisplayState(null); setDisplayError(null); setView("home"); }}>Изход</button>
        </div>
        {displayError && <p className="error-note">{displayError}</p>}
        {!displayState && !displayError && <p className="muted">Свързване със стаята…</p>}
        {displayState && <section className="display-screen">
          <div className="display-header"><b>РИТЪМ</b><span>СТАЯ {displayState.room_code} · {displayState.round ? `РУНД ${displayState.round.round_number}` : displayState.game_status === "waiting" ? "ЧАКАЛНЯ" : "КРАЙ НА ИГРАТА"}</span></div>
          <div className="display-center">
            <div className="big-note"><Music2 size={46}/></div>
            {displayState.round?.status === "revealed" ? <>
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
          <div className="leaderboard"><h3>КЛАСАЦИЯ</h3>
            {displayState.players.map((p, i) => <div className="leader-row" key={p.id}><span className="rank">#{i + 1}</span><b>{p.nickname}</b><span>{p.score} т.</span></div>)}
            {displayState.players.length === 0 && <p className="muted">Все още няма играчи.</p>}
          </div>
        </section>}
      </section>
    </main> : null}
    <footer><span>РИТЪМ · ПРОТОТИП 0.1</span><span>{authStatus === "error" ? authError : "Създадено за музикални вечери ♫"}</span></footer>
  </div>;
}