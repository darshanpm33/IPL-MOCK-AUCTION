import { useState } from 'react';
import {
  Copy,
  Check,
  Users,
  Shield,
  Sliders,
  ListPlus,
  Play,
  Lock,
  Unlock,
  Upload,
  Download,
  Trash2,
  Edit3,
  Plus,
  LogOut,
  Wifi,
  WifiOff,
  AlertCircle,
} from 'lucide-react';
import type {
  AuctionPlayer,
  IncrementMode,
  PlayerRole,
  PresentationOrder,
  RoomSnapshot,
  TeamCode,
  TeamState,
  TimerResetRule,
} from '@shared/types';
import { formatCurrencyLakhs } from '@shared/iplTeams';
import type { SessionAuth } from '@/services/api';
import { api } from '@/services/api';
import { downloadSamplePlayerCsv, parsePlayerFile } from '@/lib/excelUtils';
import { TeamBadge } from './TeamBadge';
import { TeamSquadModal } from './TeamSquadModal';

interface LobbyDashboardProps {
  snapshot: RoomSnapshot;
  session: SessionAuth;
  isConnected: boolean;
  onSnapshotUpdate: (snap: RoomSnapshot) => void;
  onLeave: () => void;
}

type HostTab = 'OVERVIEW' | 'SQUADS' | 'POOL' | 'SETTINGS';

export function LobbyDashboard({
  snapshot,
  session,
  isConnected,
  onSnapshotUpdate,
  onLeave,
}: LobbyDashboardProps) {
  const isHost = session.role === 'HOST' && Boolean(session.hostToken);
  const { room, settings, teams, participants, auction_players, existing_squad_players } = snapshot;

  const [tab, setTab] = useState<HostTab>('OVERVIEW');
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedSquadTeam, setSelectedSquadTeam] = useState<TeamCode | null>(null);

  // Add/Edit Auction Player state
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState<PlayerRole>('Batter');
  const [pNationality, setPNationality] = useState('India');
  const [pOverseas, setPOverseas] = useState(false);
  const [pBasePrice, setPBasePrice] = useState('200');
  const [pSet, setPSet] = useState('Marquee');
  const [pImage, setPImage] = useState('');
  const [pMatches, setPMatches] = useState('');
  const [pRuns, setPRuns] = useState('');
  const [pWickets, setPWickets] = useState('');

  // Team Initials Edit state
  const [editingTeam, setEditingTeam] = useState<TeamCode | null>(null);
  const [editPurseCr, setEditPurseCr] = useState('');
  const [editExistingCount, setEditExistingCount] = useState('');
  const [editOpenSlots, setEditOpenSlots] = useState('');
  const [editOverseasSlots, setEditOverseasSlots] = useState('');

  // Existing Squad Import state
  const [squadTeamCode, setSquadTeamCode] = useState<TeamCode>('CSK');
  const [squadImportText, setSquadImportText] = useState('');

  // Settings local form state
  const [timerSec, setTimerSec] = useState(String(settings.starting_timer_sec));
  const [resetRule, setResetRule] = useState<TimerResetRule>(settings.timer_reset_rule);
  const [extendSec, setExtendSec] = useState(String(settings.timer_extend_sec));
  const [incMode, setIncMode] = useState<IncrementMode>(settings.increment_mode);
  const [fixedInc, setFixedInc] = useState(String(settings.min_bid_increment_lakhs));
  const [presOrder, setPresOrder] = useState<PresentationOrder>(settings.presentation_order);
  const [autoAdvance, setAutoAdvance] = useState(String(settings.auto_advance_sec));
  const [customNote, setCustomNote] = useState(settings.custom_rules_note);

  const myParticipant = participants.find((p) => p.id === session.participantId);
  const myTeam = myParticipant?.team_code ? teams.find((t) => t.team_code === myParticipant.team_code) : null;

  const claimedTeamsCount = teams.filter((t) => t.owner_participant_id !== null).length;
  const approvedPlayersCount = auction_players.filter((p) => p.status === 'APPROVED').length;
  const pendingPlayersCount = auction_players.filter((p) => p.status === 'PENDING').length;

  const notify = (msg: string) => {
    setActionError(null);
    setActionSuccess(msg);
    setTimeout(() => setActionSuccess(null), 3500);
  };

  const runAction = async (fn: () => Promise<void>) => {
    setActionError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(room.room_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSelectTeam = (teamCode: TeamCode | null) =>
    runAction(async () => {
      const snap = await api.selectTeam(room.id, session.participantToken, teamCode);
      onSnapshotUpdate(snap);
    });

  const handleStartEditTeam = (t: TeamState) => {
    setEditingTeam(t.team_code);
    setEditPurseCr((t.remaining_purse_lakhs / 100).toFixed(2));
    setEditExistingCount(String(t.existing_squad_count));
    setEditOpenSlots(String(t.available_slots));
    setEditOverseasSlots(String(t.available_overseas_slots));
  };

  const handleSaveTeamInitials = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeam || !session.hostToken) return;
    runAction(async () => {
      const purseLakhs = Math.round(parseFloat(editPurseCr) * 100);
      const snap = await api.updateTeamInitials(room.id, session.hostToken!, editingTeam, {
        remainingPurseLakhs: purseLakhs,
        existingSquadCount: parseInt(editExistingCount, 10),
        openSlots: parseInt(editOpenSlots, 10),
        overseasSlots: parseInt(editOverseasSlots, 10),
      });
      onSnapshotUpdate(snap);
      setEditingTeam(null);
      notify(`Updated ${editingTeam} opening purse & squad slots.`);
    });
  };

  const handleImportExistingSquad = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.hostToken || !squadImportText.trim()) return;
    const lines = squadImportText
      .split(/\r?\n|,/)
      .map((l) => l.trim())
      .filter(Boolean);
    runAction(async () => {
      const snap = await api.importExistingSquad(
        room.id,
        session.hostToken!,
        squadTeamCode,
        lines.map((playerName) => ({ playerName })),
        false
      );
      onSnapshotUpdate(snap);
      setSquadImportText('');
      notify(`Imported ${lines.length} existing squad player(s) for ${squadTeamCode}.`);
    });
  };

  const resetPlayerForm = () => {
    setEditingPlayerId(null);
    setPName('');
    setPRole('Batter');
    setPNationality('India');
    setPOverseas(false);
    setPBasePrice('200');
    setPSet('Marquee');
    setPImage('');
    setPMatches('');
    setPRuns('');
    setPWickets('');
  };

  const handleSavePlayer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.hostToken) return;
    const stats: Record<string, string> = {};
    if (pMatches.trim()) stats.matches = pMatches.trim();
    if (pRuns.trim()) stats.runs = pRuns.trim();
    if (pWickets.trim()) stats.wickets = pWickets.trim();

    runAction(async () => {
      if (editingPlayerId) {
        const snap = await api.updatePlayer(room.id, session.hostToken!, editingPlayerId, {
          playerName: pName,
          role: pRole,
          nationality: pNationality,
          isOverseas: pOverseas,
          basePriceLakhs: parseInt(pBasePrice, 10),
          auctionSet: pSet,
          imageUrl: pImage,
          stats,
        });
        onSnapshotUpdate(snap);
        notify(`Updated ${pName}.`);
      } else {
        const snap = await api.addPlayer(room.id, session.hostToken!, {
          playerName: pName,
          role: pRole,
          nationality: pNationality,
          isOverseas: pOverseas,
          basePriceLakhs: parseInt(pBasePrice, 10),
          auctionSet: pSet,
          imageUrl: pImage,
          stats,
          approved: true,
        });
        onSnapshotUpdate(snap);
        notify(`Added ${pName} to auction pool.`);
      }
      resetPlayerForm();
    });
  };

  const handleStartEditPlayer = (p: AuctionPlayer) => {
    setEditingPlayerId(p.id);
    setPName(p.player_name);
    setPRole(p.role);
    setPNationality(p.nationality);
    setPOverseas(p.is_overseas);
    setPBasePrice(String(p.base_price_lakhs));
    setPSet(p.auction_set);
    setPImage(p.image_url);
    setPMatches(String(p.stats?.matches ?? ''));
    setPRuns(String(p.stats?.runs ?? ''));
    setPWickets(String(p.stats?.wickets ?? ''));
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !session.hostToken) return;
    runAction(async () => {
      const parsed = await parsePlayerFile(file);
      const res = await api.bulkAddPlayers(room.id, session.hostToken!, parsed);
      onSnapshotUpdate(res.snapshot);
      notify(`Uploaded ${res.added} player(s) from ${file.name}.`);
    });
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session.hostToken) return;
    runAction(async () => {
      const snap = await api.updateSettings(room.id, session.hostToken!, {
        starting_timer_sec: parseInt(timerSec, 10),
        timer_reset_rule: resetRule,
        timer_extend_sec: parseInt(extendSec, 10),
        increment_mode: incMode,
        min_bid_increment_lakhs: parseInt(fixedInc, 10),
        presentation_order: presOrder,
        auto_advance_sec: parseInt(autoAdvance, 10),
        custom_rules_note: customNote,
      });
      onSnapshotUpdate(snap);
      notify('Auction settings saved.');
    });
  };

  const canHostStart =
    room.pool_locked &&
    approvedPlayersCount > 0 &&
    (room.custom_participant_mode ? claimedTeamsCount >= 1 : claimedTeamsCount === 10);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-neutral-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#FFD700] flex items-center justify-center font-black text-neutral-900">
              IPL
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-base sm:text-lg text-neutral-900">{room.room_name}</h1>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold uppercase bg-[#FFF9D6] border border-[#FFD700] text-neutral-900">
                  {room.status}
                </span>
              </div>
              <p className="text-xs text-neutral-500">
                Host: <span className="font-semibold text-neutral-700">{room.host_name}</span> •{' '}
                {participants.filter((p) => p.is_connected).length} connected
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Room Code Pill */}
            <div className="flex items-center gap-2 bg-neutral-900 text-white px-3 py-1.5 rounded-xl">
              <span className="text-[11px] uppercase tracking-wider text-neutral-400 font-semibold">Code</span>
              <span className="font-mono-num font-bold text-sm tracking-widest text-[#FFD700]">{room.room_code}</span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="p-1 rounded-lg hover:bg-neutral-800 text-neutral-300 hover:text-[#FFD700] transition cursor-pointer"
                title="Copy Room Code"
              >
                {copied ? <Check className="h-4 w-4 text-[#FFD700]" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border ${
                isConnected
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {isConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isConnected ? 'Live' : 'Reconnecting'}</span>
            </span>

            <button
              type="button"
              onClick={onLeave}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-semibold text-neutral-700 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Leave
            </button>
          </div>
        </div>

        {/* Host Sub-Nav */}
        {isHost && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto border-t border-neutral-100">
            {(
              [
                { id: 'OVERVIEW', label: 'Overview & Teams', icon: Users },
                { id: 'SQUADS', label: 'Existing Squads & Purse', icon: Shield },
                { id: 'POOL', label: `Auction Player Pool (${auction_players.length})`, icon: ListPlus },
                { id: 'SETTINGS', label: 'Auction Settings', icon: Sliders },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-bold border-b-2 whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'border-[#FFD700] text-neutral-900 bg-[#FFFDF2]'
                      : 'border-transparent text-neutral-500 hover:text-neutral-900'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {actionError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}
        {actionSuccess && (
          <div className="rounded-xl border border-[#FFD700] bg-[#FFF9D6] px-4 py-3 text-sm font-semibold text-neutral-900">
            {actionSuccess}
          </div>
        )}

        {/* PARTICIPANT VIEW */}
        {!isHost && (
          <div className="space-y-6">
            {/* Participant Status Banner */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Participant Waiting Lobby
                </p>
                <h2 className="text-xl font-extrabold text-neutral-900 mt-0.5">
                  Welcome, {myParticipant?.display_name || session.displayName}
                </h2>
                <p className="text-sm text-neutral-600 mt-1">
                  {myTeam
                    ? `You are representing ${myTeam.team_name} (${myTeam.team_code}). Waiting for host to start the auction.`
                    : 'Select exactly one available IPL franchise below to enter the auction.'}
                </p>
              </div>
              {myTeam && (
                <div className="flex items-center gap-3 bg-[#FFFDF0] border border-[#FFD700] rounded-xl px-4 py-2.5">
                  <TeamBadge teamCode={myTeam.team_code} size="md" />
                  <div>
                    <p className="text-xs font-bold text-neutral-500 uppercase">Your Team</p>
                    <p className="font-extrabold text-neutral-900">{myTeam.team_name}</p>
                    <p className="text-xs font-mono-num font-bold text-neutral-700">
                      Purse: {formatCurrencyLakhs(myTeam.remaining_purse_lakhs, true)} • {myTeam.available_slots} slots
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* 10 IPL Teams Selection Grid */}
            <div>
              <h3 className="text-base font-extrabold text-neutral-900 mb-3">
                Select Your IPL Franchise ({claimedTeamsCount}/10 Claimed)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {teams.map((team) => {
                  const isMine = team.owner_participant_id === session.participantId;
                  const isTakenByOther = Boolean(team.owner_participant_id && !isMine);
                  return (
                    <div
                      key={team.team_code}
                      className={`rounded-2xl border p-4 bg-white shadow-sm transition flex flex-col justify-between ${
                        isMine
                          ? 'border-[#FFD700] ring-2 ring-[#FFD700]/50 bg-[#FFFDF5]'
                          : isTakenByOther
                          ? 'border-neutral-200 opacity-70 bg-neutral-50'
                          : 'border-neutral-200 hover:border-[#FFD700]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <TeamBadge teamCode={team.team_code} size="sm" />
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              isMine
                                ? 'bg-[#FFD700] text-neutral-900'
                                : isTakenByOther
                                ? 'bg-neutral-200 text-neutral-700'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {isMine ? 'Selected' : isTakenByOther ? 'Taken' : 'Available'}
                          </span>
                        </div>
                        <h4 className="font-bold text-sm text-neutral-900 leading-snug mb-2">{team.team_name}</h4>
                        <div className="space-y-1 text-xs text-neutral-600 font-mono-num">
                          <div className="flex justify-between">
                            <span>Purse:</span>
                            <span className="font-bold text-neutral-900">
                              {formatCurrencyLakhs(team.remaining_purse_lakhs, true)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Existing:</span>
                            <span className="font-semibold">{team.existing_squad_count}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Open Slots:</span>
                            <span className="font-semibold">{team.available_slots}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Overseas Slots:</span>
                            <span className="font-semibold">{team.available_overseas_slots}</span>
                          </div>
                        </div>
                        {isTakenByOther && (
                          <p className="mt-2 text-xs font-semibold text-neutral-600 truncate">
                            Owner: {team.owner_display_name}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 flex gap-2">
                        <button
                          type="button"
                          disabled={busy || isTakenByOther}
                          onClick={() => handleSelectTeam(isMine ? null : team.team_code)}
                          className={`flex-1 py-2 rounded-xl text-xs font-extrabold uppercase tracking-wide transition cursor-pointer ${
                            isMine
                              ? 'bg-neutral-900 text-white hover:bg-neutral-800'
                              : isTakenByOther
                              ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed'
                              : 'bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900'
                          }`}
                        >
                          {isMine ? 'Release' : isTakenByOther ? 'Taken' : 'Select'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSquadTeam(team.team_code)}
                          className="px-3 py-2 rounded-xl border border-neutral-300 hover:border-[#FFD700] hover:bg-[#FFF9D6] text-xs font-extrabold uppercase cursor-pointer"
                        >
                          Squad
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Approved Pool Preview */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-extrabold text-neutral-900">
                  Auction Player Pool Preview ({approvedPlayersCount} Approved)
                </h3>
                <span className="text-xs font-semibold text-neutral-500">
                  {room.pool_locked ? 'Pool Locked by Host' : 'Host is preparing pool'}
                </span>
              </div>
              {approvedPlayersCount === 0 ? (
                <p className="text-sm text-neutral-500">No players approved yet by the host.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 max-h-64 overflow-y-auto">
                  {auction_players
                    .filter((p) => p.status === 'APPROVED')
                    .map((p) => (
                      <div key={p.id} className="rounded-xl border border-neutral-200 px-3 py-2 text-xs flex justify-between items-center">
                        <div>
                          <p className="font-bold text-neutral-900">{p.player_name}</p>
                          <p className="text-neutral-500">
                            {p.role} • {p.is_overseas ? 'OS' : 'IND'}
                          </p>
                        </div>
                        <span className="font-mono-num font-bold bg-[#FFF9D6] px-2 py-0.5 rounded">
                          {formatCurrencyLakhs(p.base_price_lakhs)}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* HOST TAB 1: OVERVIEW & TEAMS */}
        {isHost && tab === 'OVERVIEW' && (
          <div className="space-y-6">
            {/* Readiness & Start Bar */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <h2 className="text-lg font-extrabold text-neutral-900">Auction Launch Checklist</h2>
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      room.pool_locked
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    1. Pool Locked: {room.pool_locked ? `Yes (${approvedPlayersCount} players)` : 'No'}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      claimedTeamsCount === 10 || (room.custom_participant_mode && claimedTeamsCount >= 1)
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    2. Teams Claimed: {claimedTeamsCount}/10
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 pt-1 text-xs font-semibold text-neutral-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={room.custom_participant_mode}
                    onChange={(e) =>
                      runAction(async () => {
                        const snap = await api.updateSettings(room.id, session.hostToken!, {
                          custom_participant_mode: e.target.checked,
                        });
                        onSnapshotUpdate(snap);
                      })
                    }
                    className="rounded border-neutral-300 text-[#FFD700] focus:ring-[#FFD700]"
                  />
                  Enable Custom Participant Mode (allow starting with fewer than 10 claimed teams)
                </label>
              </div>

              <button
                type="button"
                disabled={busy || !canHostStart}
                onClick={() =>
                  runAction(async () => {
                    const snap = await api.startAuction(room.id, session.hostToken!);
                    onSnapshotUpdate(snap);
                  })
                }
                className="w-full lg:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] disabled:bg-neutral-200 disabled:text-neutral-500 text-neutral-900 font-extrabold text-sm uppercase tracking-wide shadow-sm transition cursor-pointer"
              >
                <Play className="h-4 w-4 fill-current" /> Start Live Auction
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Connected Participants */}
              <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
                <h3 className="font-extrabold text-neutral-900 mb-3">
                  Connected Participants ({participants.length})
                </h3>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {participants.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl border border-neutral-100 bg-neutral-50 px-3 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            p.is_connected ? 'bg-emerald-500' : 'bg-neutral-300'
                          }`}
                        />
                        <div>
                          <p className="text-sm font-bold text-neutral-900">
                            {p.display_name}{' '}
                            {p.role === 'HOST' && (
                              <span className="text-[10px] bg-[#FFD700] px-1.5 py-0.5 rounded font-extrabold ml-1">
                                HOST
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-neutral-500">
                            {p.team_code ? `Owns ${p.team_code}` : 'No team selected'}
                          </p>
                        </div>
                      </div>
                      {p.team_code && <TeamBadge teamCode={p.team_code} size="xs" />}
                    </div>
                  ))}
                </div>
              </div>

              {/* 10 Teams Status */}
              <div className="lg:col-span-2 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-extrabold text-neutral-900">10 IPL Teams Status</h3>
                  <span className="text-xs text-neutral-500">Host can optionally claim an unclaimed team</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {teams.map((t) => {
                    const isMine = t.owner_participant_id === session.participantId;
                    return (
                      <div
                        key={t.team_code}
                        className="rounded-xl border border-neutral-200 p-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <TeamBadge teamCode={t.team_code} size="sm" />
                          <div className="min-w-0">
                            <p className="font-bold text-sm text-neutral-900 truncate">{t.team_name}</p>
                            <p className="text-xs text-neutral-500 truncate">
                              {t.owner_display_name ? `Owner: ${t.owner_display_name}` : 'Unclaimed'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-mono-num font-bold text-neutral-700">
                            {formatCurrencyLakhs(t.remaining_purse_lakhs, true)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedSquadTeam(t.team_code)}
                            className="px-2 py-1 rounded-lg border border-neutral-300 hover:border-[#FFD700] hover:bg-[#FFF9D6] text-[11px] font-bold cursor-pointer"
                          >
                            Squad
                          </button>
                          {(!t.owner_participant_id || isMine) && (
                            <button
                              type="button"
                              onClick={() => handleSelectTeam(isMine ? null : t.team_code)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                                isMine
                                  ? 'bg-neutral-900 text-white'
                                  : 'bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900'
                              }`}
                            >
                              {isMine ? 'Release' : 'Claim'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* HOST TAB 2: EXISTING SQUADS & PURSE */}
        {isHost && tab === 'SQUADS' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <div className="mb-4">
                <h2 className="text-lg font-extrabold text-neutral-900">
                  Team Opening Purse & Existing Squad Strength
                </h2>
                <p className="text-xs text-neutral-600 mt-0.5">
                  Initialized with your supplied IPL franchise values. Verify or edit any team before starting.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-neutral-50 border-y border-neutral-200 text-xs uppercase text-neutral-500">
                    <tr>
                      <th className="py-2.5 px-3">Team</th>
                      <th className="py-2.5 px-3">Remaining Purse</th>
                      <th className="py-2.5 px-3">Existing Squad</th>
                      <th className="py-2.5 px-3">Open Slots</th>
                      <th className="py-2.5 px-3">Overseas Slots</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {teams.map((t) => (
                      <tr key={t.team_code} className="hover:bg-neutral-50">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5">
                            <TeamBadge teamCode={t.team_code} size="xs" />
                            <span className="font-bold text-neutral-900">{t.team_name}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono-num font-bold">
                          {formatCurrencyLakhs(t.remaining_purse_lakhs, true)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num">{t.existing_squad_count}</td>
                        <td className="py-2.5 px-3 font-mono-num">{t.available_slots}</td>
                        <td className="py-2.5 px-3 font-mono-num">{t.available_overseas_slots}</td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleStartEditTeam(t)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-200 hover:border-[#FFD700] hover:bg-[#FFF9D6] text-xs font-bold cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" /> Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {editingTeam && (
                <form
                  onSubmit={handleSaveTeamInitials}
                  className="mt-4 p-4 rounded-xl border border-[#FFD700] bg-[#FFFDF2] grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
                >
                  <div>
                    <label className="block text-xs font-bold mb-1">Purse ({editingTeam}) in Cr</label>
                    <input
                      type="number"
                      step="0.05"
                      required
                      value={editPurseCr}
                      onChange={(e) => setEditPurseCr(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-1.5 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Existing Squad</label>
                    <input
                      type="number"
                      min="0"
                      required
                      value={editExistingCount}
                      onChange={(e) => setEditExistingCount(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-1.5 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Open Slots</label>
                    <input
                      type="number"
                      min="0"
                      required
                      value={editOpenSlots}
                      onChange={(e) => setEditOpenSlots(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-1.5 text-sm bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Overseas Slots</label>
                    <input
                      type="number"
                      min="0"
                      required
                      value={editOverseasSlots}
                      onChange={(e) => setEditOverseasSlots(e.target.value)}
                      className="w-full rounded-lg border border-neutral-300 px-3 py-1.5 text-sm bg-white"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2 px-3 rounded-lg bg-[#FFD700] font-bold text-xs uppercase cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTeam(null)}
                      className="py-2 px-3 rounded-lg border border-neutral-300 bg-white font-semibold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Category 1: Existing Squad Player Database */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div>
                <h3 className="font-extrabold text-neutral-900 mb-1">
                  Import Existing Squad Players (Category 1)
                </h3>
                <p className="text-xs text-neutral-600 mb-3">
                  Existing players are kept strictly separate from the auction pool and cannot be auctioned again. Use{' '}
                  <code>*</code> for overseas and <code>(T)</code> for traded players (e.g.{' '}
                  <code>Matheesha Pathirana *</code>, <code>KL Rahul (T)</code>).
                </p>
                <form onSubmit={handleImportExistingSquad} className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold mb-1">Franchise</label>
                    <select
                      value={squadTeamCode}
                      onChange={(e) => setSquadTeamCode(e.target.value as TeamCode)}
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm bg-white"
                    >
                      {teams.map((t) => (
                        <option key={t.team_code} value={t.team_code}>
                          {t.team_code} — {t.team_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Player Names (one per line or comma-separated)</label>
                    <textarea
                      rows={5}
                      value={squadImportText}
                      onChange={(e) => setSquadImportText(e.target.value)}
                      placeholder={'MS Dhoni\nRuturaj Gaikwad\nMatheesha Pathirana *\nRavindra Jadeja (T)'}
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2.5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-bold text-xs uppercase cursor-pointer"
                  >
                    Import to {squadTeamCode} Existing Squad
                  </button>
                </form>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-extrabold text-neutral-900">
                    Retained Squad for {squadTeamCode} (
                    {existing_squad_players.filter((p) => p.team_code === squadTeamCode).length})
                  </h3>
                  <select
                    value={squadTeamCode}
                    onChange={(e) => setSquadTeamCode(e.target.value as TeamCode)}
                    className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-bold bg-white"
                  >
                    {teams.map((t) => (
                      <option key={t.team_code} value={t.team_code}>
                        {t.team_code} ({existing_squad_players.filter((p) => p.team_code === t.team_code).length})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="max-h-72 overflow-y-auto space-y-1.5 border border-neutral-100 rounded-xl p-2 bg-neutral-50">
                  {existing_squad_players.filter((p) => p.team_code === squadTeamCode).length === 0 ? (
                    <p className="text-xs text-neutral-500 p-3">
                      No retained players found for {squadTeamCode}.
                    </p>
                  ) : (
                    existing_squad_players
                      .filter((p) => p.team_code === squadTeamCode)
                      .map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between bg-white rounded-lg border border-neutral-200 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-neutral-900 truncate">{p.player_name}</span>
                            <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 font-bold text-[10px]">
                              {p.status || 'RETAINED'}
                            </span>
                            {p.is_overseas && (
                              <span className="px-1.5 py-0.5 rounded bg-neutral-900 text-[#FFD700] font-bold text-[10px]">
                                * OS
                              </span>
                            )}
                            {p.is_traded && (
                              <span className="px-1.5 py-0.5 rounded bg-[#FFF9D6] border border-[#FFD700] text-neutral-900 font-bold text-[10px]">
                                (T)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {p.salary_lakhs !== null && (
                              <span className="font-mono-num font-bold text-neutral-700">
                                {formatCurrencyLakhs(p.salary_lakhs)}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                runAction(async () => {
                                  const snap = await api.deleteExistingSquadPlayer(
                                    room.id,
                                    session.hostToken!,
                                    p.id
                                  );
                                  onSnapshotUpdate(snap);
                                })
                              }
                              className="text-neutral-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* HOST TAB 3: AUCTION PLAYER POOL */}
        {isHost && tab === 'POOL' && (
          <div className="space-y-6">
            {/* Lock / Upload Toolbar */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-extrabold text-neutral-900">
                  Host-Approved Auction Pool (Category 2)
                </h2>
                <p className="text-xs text-neutral-600">
                  {approvedPlayersCount} Approved • {pendingPlayersCount} Pending •{' '}
                  {room.pool_locked ? 'Pool is LOCKED for auction' : 'Pool is UNLOCKED for editing'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={downloadSamplePlayerCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-50 text-xs font-bold cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Sample CSV
                </button>
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 bg-white hover:border-[#FFD700] text-xs font-bold ${
                    room.pool_locked ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" /> Upload CSV / Excel
                  <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFileUpload} className="hidden" />
                </label>
                {pendingPlayersCount > 0 && (
                  <button
                    type="button"
                    disabled={room.pool_locked}
                    onClick={() =>
                      runAction(async () => {
                        const snap = await api.approveAllPlayers(room.id, session.hostToken!);
                        onSnapshotUpdate(snap);
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Approve All ({pendingPlayersCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    runAction(async () => {
                      const snap = await api.setPoolLock(room.id, session.hostToken!, !room.pool_locked);
                      onSnapshotUpdate(snap);
                      notify(room.pool_locked ? 'Auction pool unlocked.' : 'Auction pool approved & locked!');
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold uppercase cursor-pointer ${
                    room.pool_locked
                      ? 'bg-neutral-900 text-[#FFD700]'
                      : 'bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900'
                  }`}
                >
                  {room.pool_locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {room.pool_locked ? 'Unlock Pool' : 'Approve & Lock Pool'}
                </button>
              </div>
            </div>

            {/* Add / Edit Player Form */}
            {!room.pool_locked && (
              <form
                onSubmit={handleSavePlayer}
                className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-extrabold text-sm text-neutral-900">
                    {editingPlayerId ? 'Edit Auction Player' : 'Add Player to Auction Pool'}
                  </h3>
                  {editingPlayerId && (
                    <button
                      type="button"
                      onClick={resetPlayerForm}
                      className="text-xs font-semibold text-neutral-500 hover:text-neutral-900 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-bold mb-1">Player Name *</label>
                    <input
                      type="text"
                      required
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      placeholder="e.g. Rishabh Pant"
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Role *</label>
                    <select
                      value={pRole}
                      onChange={(e) => setPRole(e.target.value as PlayerRole)}
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm bg-white"
                    >
                      <option value="Batter">Batter</option>
                      <option value="Bowler">Bowler</option>
                      <option value="All-rounder">All-rounder</option>
                      <option value="Wicketkeeper">Wicketkeeper</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Nationality *</label>
                    <input
                      type="text"
                      required
                      value={pNationality}
                      onChange={(e) => {
                        setPNationality(e.target.value);
                        setPOverseas(e.target.value.trim().toLowerCase() !== 'india');
                      }}
                      placeholder="India / Australia / England..."
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Base Price (Lakhs) *</label>
                    <input
                      type="number"
                      min="5"
                      step="5"
                      required
                      value={pBasePrice}
                      onChange={(e) => setPBasePrice(e.target.value)}
                      placeholder="200 = ₹2.00 Cr"
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Auction Set / Category</label>
                    <input
                      type="text"
                      value={pSet}
                      onChange={(e) => setPSet(e.target.value)}
                      placeholder="Marquee / Batters 1"
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">Image URL (optional)</label>
                    <input
                      type="url"
                      value={pImage}
                      onChange={(e) => setPImage(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-bold mb-1">Matches</label>
                      <input
                        type="text"
                        value={pMatches}
                        onChange={(e) => setPMatches(e.target.value)}
                        className="w-full rounded-xl border border-neutral-300 px-2 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">Runs</label>
                      <input
                        type="text"
                        value={pRuns}
                        onChange={(e) => setPRuns(e.target.value)}
                        className="w-full rounded-xl border border-neutral-300 px-2 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">Wkts</label>
                      <input
                        type="text"
                        value={pWickets}
                        onChange={(e) => setPWickets(e.target.value)}
                        className="w-full rounded-xl border border-neutral-300 px-2 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer pb-2">
                      <input
                        type="checkbox"
                        checked={pOverseas}
                        onChange={(e) => setPOverseas(e.target.checked)}
                      />
                      Overseas
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-extrabold text-xs uppercase cursor-pointer"
                    >
                      <Plus className="h-4 w-4" /> {editingPlayerId ? 'Update' : 'Add Player'}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Player Pool Preview Table */}
            <div className="rounded-2xl border border-neutral-200 bg-white shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-xs uppercase text-neutral-500">
                    <tr>
                      <th className="py-2.5 px-4">#</th>
                      <th className="py-2.5 px-4">Player</th>
                      <th className="py-2.5 px-4">Role</th>
                      <th className="py-2.5 px-4">Nationality</th>
                      <th className="py-2.5 px-4">Set</th>
                      <th className="py-2.5 px-4">Base Price</th>
                      <th className="py-2.5 px-4">Status</th>
                      {!room.pool_locked && <th className="py-2.5 px-4 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {auction_players.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-neutral-500">
                          No players in the auction pool yet. Add players manually or upload a CSV/Excel file above.
                        </td>
                      </tr>
                    ) : (
                      auction_players.map((p, idx) => (
                        <tr key={p.id} className="hover:bg-neutral-50">
                          <td className="py-2.5 px-4 font-mono-num text-xs text-neutral-500">{idx + 1}</td>
                          <td className="py-2.5 px-4 font-bold text-neutral-900">{p.player_name}</td>
                          <td className="py-2.5 px-4 text-xs">{p.role}</td>
                          <td className="py-2.5 px-4 text-xs">
                            {p.nationality}{' '}
                            <span
                              className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                p.is_overseas
                                  ? 'bg-neutral-900 text-[#FFD700]'
                                  : 'bg-neutral-100 text-neutral-700'
                              }`}
                            >
                              {p.is_overseas ? 'OS' : 'IND'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-neutral-600">{p.auction_set}</td>
                          <td className="py-2.5 px-4 font-mono-num font-bold">
                            {formatCurrencyLakhs(p.base_price_lakhs)}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FFF9D6] text-neutral-900">
                              {p.status}
                            </span>
                          </td>
                          {!room.pool_locked && (
                            <td className="py-2.5 px-4 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => handleStartEditPlayer(p)}
                                className="text-neutral-500 hover:text-neutral-900 cursor-pointer"
                              >
                                <Edit3 className="h-4 w-4 inline" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  runAction(async () => {
                                    const snap = await api.deletePlayer(room.id, session.hostToken!, p.id);
                                    onSnapshotUpdate(snap);
                                  })
                                }
                                className="text-neutral-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4 inline" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* HOST TAB 4: AUCTION SETTINGS */}
        {isHost && tab === 'SETTINGS' && (
          <form
            onSubmit={handleSaveSettings}
            className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm max-w-3xl space-y-5"
          >
            <div>
              <h2 className="text-lg font-extrabold text-neutral-900">Auction Rules & Timer Configuration</h2>
              <p className="text-xs text-neutral-600">
                Server-authoritative timer and increment rules synchronized for all participants.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold mb-1">Starting Bidding Timer (seconds)</label>
                <input
                  type="number"
                  min="5"
                  max="180"
                  value={timerSec}
                  onChange={(e) => setTimerSec(e.target.value)}
                  className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">Timer Reset Rule After Valid Bid</label>
                <select
                  value={resetRule}
                  onChange={(e) => setResetRule(e.target.value as TimerResetRule)}
                  className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="RESET_FULL">Reset to Full Starting Timer</option>
                  <option value="EXTEND_BY_X">Extend Minimum Remaining Time (e.g. 10s)</option>
                  <option value="FIXED_NO_RESET">Fixed Countdown (No Reset)</option>
                </select>
              </div>

              {resetRule === 'EXTEND_BY_X' && (
                <div>
                  <label className="block text-xs font-bold mb-1">Extension Floor (seconds)</label>
                  <input
                    type="number"
                    min="3"
                    max="60"
                    value={extendSec}
                    onChange={(e) => setExtendSec(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold mb-1">Bid Increment Mode</label>
                <select
                  value={incMode}
                  onChange={(e) => setIncMode(e.target.value as IncrementMode)}
                  className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="IPL_SLABS">Standard IPL Slabs (+5L / +10L / +20L / +25L)</option>
                  <option value="FIXED">Fixed Increment</option>
                </select>
              </div>

              {incMode === 'FIXED' && (
                <div>
                  <label className="block text-xs font-bold mb-1">Fixed Bid Increment (Lakhs)</label>
                  <input
                    type="number"
                    min="5"
                    step="5"
                    value={fixedInc}
                    onChange={(e) => setFixedInc(e.target.value)}
                    className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold mb-1">Player Presentation Order</label>
                <select
                  value={presOrder}
                  onChange={(e) => setPresOrder(e.target.value as PresentationOrder)}
                  className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="SET_ORDER">By Auction Set & Upload Order</option>
                  <option value="BASE_PRICE_DESC">Highest Base Price First</option>
                  <option value="RANDOM">Randomized Order</option>
                  <option value="MANUAL">Manual Host Order</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold mb-1">
                  Auto-Advance After SOLD/UNSOLD (seconds, 0 = manual)
                </label>
                <input
                  type="number"
                  min="0"
                  max="30"
                  value={autoAdvance}
                  onChange={(e) => setAutoAdvance(e.target.value)}
                  className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Custom Auction Rules Note (visible to all)</label>
              <textarea
                rows={2}
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Optional house rules..."
                className="w-full rounded-xl border border-neutral-300 px-3 py-2 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="px-6 py-3 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-extrabold text-xs uppercase tracking-wide cursor-pointer"
            >
              Save Auction Settings
            </button>
          </form>
        )}
      </main>

      <TeamSquadModal
        snapshot={snapshot}
        teamCode={selectedSquadTeam}
        participantToken={session.participantToken}
        onClose={() => setSelectedSquadTeam(null)}
      />
    </div>
  );
}
