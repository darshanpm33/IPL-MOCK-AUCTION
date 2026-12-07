import { useEffect, useMemo, useState } from 'react';
import {
  Gavel,
  Pause,
  Play,
  SkipForward,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Flag,
  Clock,
  Wifi,
  WifiOff,
  AlertTriangle,
  Undo2,
  User,
  LogOut,
  BarChart3,
} from 'lucide-react';
import type { RoomSnapshot, TeamCode } from '@shared/types';
import { formatCurrencyLakhs, getMinimumNextBidLakhs } from '@shared/iplTeams';
import { api, type SessionAuth } from '@/services/api';
import { TeamBadge } from './TeamBadge';
import { TeamSquadModal } from './TeamSquadModal';

interface LiveAuctionScreenProps {
  snapshot: RoomSnapshot;
  session: SessionAuth;
  isConnected: boolean;
  serverOffsetMs: number;
  onSnapshotUpdate: (snap: RoomSnapshot) => void;
  onPlaceBidSocket: (amountLakhs?: number) => Promise<void>;
  onOpenSummary: () => void;
  onLeave: () => void;
}

export function LiveAuctionScreen({
  snapshot,
  session,
  isConnected,
  serverOffsetMs,
  onSnapshotUpdate,
  onPlaceBidSocket,
  onOpenSummary,
  onLeave,
}: LiveAuctionScreenProps) {
  const isHost = session.role === 'HOST' && Boolean(session.hostToken);
  const { room, settings, teams, participants, auction_players, current_bids, purchases, events } = snapshot;

  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [bidError, setBidError] = useState<string | null>(null);
  const [bidding, setBidding] = useState(false);
  const [customBidLakhs, setCustomBidLakhs] = useState('');
  const [hostModal, setHostModal] = useState<'NONE' | 'UNSOLD' | 'REVERSE'>('NONE');
  const [reverseTargetId, setReverseTargetId] = useState<string>('');
  const [reverseReason, setReverseReason] = useState<string>('');
  const [selectedSquadTeam, setSelectedSquadTeam] = useState<TeamCode | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 100);
    return () => clearInterval(id);
  }, [serverOffsetMs]);

  const currentPlayer = useMemo(
    () => auction_players.find((p) => p.id === room.current_player_id) || null,
    [auction_players, room.current_player_id]
  );

  const myParticipant = participants.find((p) => p.id === session.participantId);
  const myTeam = myParticipant?.team_code ? teams.find((t) => t.team_code === myParticipant.team_code) : null;

  const remainingSec = useMemo(() => {
    if (room.status === 'PAUSED' && room.timer_remaining_ms !== null) {
      return Math.max(0, Math.ceil(room.timer_remaining_ms / 1000));
    }
    if (!room.timer_ends_at) return 0;
    return Math.max(0, Math.ceil((room.timer_ends_at - nowMs) / 1000));
  }, [room.status, room.timer_remaining_ms, room.timer_ends_at, nowMs]);

  const hasHighestBidder = room.highest_bidder_team_code !== null;
  const nextMinBidLakhs = currentPlayer
    ? getMinimumNextBidLakhs(
        currentPlayer.base_price_lakhs,
        room.current_bid_lakhs,
        hasHighestBidder,
        settings.increment_mode,
        settings.min_bid_increment_lakhs
      )
    : 0;

  // Compute exact client-side eligibility hint (server still enforces authoritatively!)
  const bidEligibility = useMemo(() => {
    if (!myTeam) return { allowed: false, reason: 'Spectator mode (no team assigned)' };
    if (room.status !== 'LIVE') return { allowed: false, reason: `Auction is ${room.status}` };
    if (!currentPlayer) return { allowed: false, reason: 'Waiting for next player...' };
    if (remainingSec <= 0) return { allowed: false, reason: 'Timer expired — settling...' };
    if (room.highest_bidder_team_code === myTeam.team_code) {
      return { allowed: false, reason: `${myTeam.team_code} holds the highest bid` };
    }
    if (myTeam.available_slots <= 0) {
      return { allowed: false, reason: 'No squad slots remaining' };
    }
    if (currentPlayer.is_overseas && myTeam.available_overseas_slots <= 0) {
      return { allowed: false, reason: 'Overseas slot limit reached' };
    }
    if (myTeam.remaining_purse_lakhs < nextMinBidLakhs) {
      return {
        allowed: false,
        reason: `Insufficient purse (need ${formatCurrencyLakhs(nextMinBidLakhs)})`,
      };
    }
    return { allowed: true, reason: '' };
  }, [myTeam, room.status, room.highest_bidder_team_code, currentPlayer, remainingSec, nextMinBidLakhs]);

  const handleBid = async (amountLakhs?: number) => {
    setBidError(null);
    setBidding(true);
    try {
      await onPlaceBidSocket(amountLakhs);
      setCustomBidLakhs('');
    } catch (err) {
      setBidError(err instanceof Error ? err.message : 'Bid rejected.');
    } finally {
      setBidding(false);
    }
  };

  const runHostAction = async (fn: () => Promise<void>) => {
    setBidError(null);
    try {
      await fn();
    } catch (err) {
      setBidError(err instanceof Error ? err.message : 'Host action failed.');
    }
  };

  const unsoldOrSkippedPlayers = auction_players.filter(
    (p) => p.status === 'UNSOLD' || p.status === 'SKIPPED'
  );
  const activePurchases = purchases.filter((p) => !p.is_reversed);
  const approvedQueueCount = auction_players.filter((p) => p.status === 'APPROVED').length;

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 flex flex-col">
      {/* Top Broadcast Header */}
      <header className="bg-white border-b border-neutral-200 sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-[#FFD700] flex items-center justify-center shadow-sm">
              <Gavel className="h-5 w-5 text-neutral-900" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-black text-sm sm:text-base text-neutral-900">{room.room_name}</h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold uppercase ${
                    room.status === 'LIVE'
                      ? 'bg-[#FFD700] text-neutral-900'
                      : 'bg-neutral-900 text-[#FFD700]'
                  }`}
                >
                  {room.status}
                </span>
              </div>
              <p className="text-[11px] text-neutral-500">
                Code: <span className="font-mono-num font-bold text-neutral-800">{room.room_code}</span> •{' '}
                Queue: {approvedQueueCount} left • Sold: {activePurchases.length}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {myTeam && (
              <div className="hidden md:flex items-center gap-2 bg-[#FFFDF0] border border-[#FFD700] px-3 py-1 rounded-xl">
                <TeamBadge teamCode={myTeam.team_code} size="xs" />
                <span className="text-xs font-mono-num font-bold">
                  {formatCurrencyLakhs(myTeam.remaining_purse_lakhs, true)}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={onOpenSummary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 bg-white hover:border-[#FFD700] text-xs font-bold cursor-pointer"
            >
              <BarChart3 className="h-3.5 w-3.5" /> Squads
            </button>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border ${
                isConnected
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {isConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            </span>
            <button
              type="button"
              onClick={onLeave}
              className="p-1.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-neutral-600 cursor-pointer"
              title="Leave Room"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Column Broadcast Layout */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-4 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT SECTION: ALL 10 TEAMS */}
        <section className="lg:col-span-3 bg-white rounded-2xl border border-neutral-200 shadow-sm p-3.5 flex flex-col max-h-[calc(100vh-12rem)]">
          <div className="flex items-center justify-between mb-2.5 px-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500">
              Franchise Purses & Slots
            </h2>
            <span className="text-[11px] font-semibold text-neutral-400">10 Teams</span>
          </div>
          <div className="space-y-2 overflow-y-auto pr-1 flex-1">
            {teams.map((t) => {
              const isHighest = room.highest_bidder_team_code === t.team_code;
              const isMine = myTeam?.team_code === t.team_code;
              return (
                <div
                  key={t.team_code}
                  className={`rounded-xl border p-2.5 transition ${
                    isHighest
                      ? 'border-[#FFD700] bg-[#FFF9D6] ring-2 ring-[#FFD700]/60'
                      : isMine
                      ? 'border-neutral-900 bg-neutral-50'
                      : 'border-neutral-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <TeamBadge teamCode={t.team_code} size="xs" />
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-neutral-900 truncate">
                          {t.team_code}
                          {isMine && <span className="ml-1 text-[10px] text-neutral-500">(You)</span>}
                        </p>
                        <p className="text-[10px] text-neutral-500 truncate">
                          {t.owner_display_name || 'Unclaimed'}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-mono-num font-black text-neutral-900">
                        {formatCurrencyLakhs(t.remaining_purse_lakhs, true)}
                      </p>
                      <p className="text-[10px] font-mono-num text-neutral-500">
                        +{t.purchased_count} bought • {t.available_slots} left • {t.available_overseas_slots} OS
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 pt-1.5 border-t border-neutral-100 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-neutral-500">
                      Squad: {t.total_squad_size}/{t.max_squad_size}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSquadTeam(t.team_code)}
                      className="px-2.5 py-0.5 rounded-lg bg-neutral-900 hover:bg-[#FFD700] text-white hover:text-neutral-900 text-[10px] font-extrabold uppercase tracking-wider transition cursor-pointer"
                    >
                      SQUAD
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* CENTRE SECTION: CURRENT PLAYER & TIMER */}
        <section className="lg:col-span-6 flex flex-col gap-4">
          {bidError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-700 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{bidError}</span>
            </div>
          )}

          {/* Active Player Card OR Result Overlay */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 sm:p-6 flex-1 flex flex-col justify-between relative overflow-hidden">
            {currentPlayer ? (
              <>
                {/* Top Meta + Timer */}
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-neutral-100 text-neutral-800 text-xs font-bold">
                      {currentPlayer.auction_set}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-extrabold uppercase ${
                        currentPlayer.is_overseas
                          ? 'bg-neutral-900 text-[#FFD700]'
                          : 'bg-[#FFF9D6] text-neutral-900 border border-[#FFD700]'
                      }`}
                    >
                      {currentPlayer.is_overseas ? 'Overseas' : 'Indian'}
                    </span>
                  </div>

                  {/* Synchronized Countdown Timer */}
                  <div
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl font-mono-num font-black text-xl border-2 transition ${
                      room.status === 'PAUSED'
                        ? 'bg-neutral-100 border-neutral-300 text-neutral-600'
                        : remainingSec <= 5
                        ? 'bg-red-50 border-red-500 text-red-600 animate-pulse'
                        : 'bg-[#FFF9D6] border-[#FFD700] text-neutral-900'
                    }`}
                  >
                    <Clock className="h-5 w-5" />
                    <span>{room.status === 'PAUSED' ? `PAUSED (${remainingSec}s)` : `${remainingSec}s`}</span>
                  </div>
                </div>

                {/* Player Profile */}
                <div className="flex flex-col sm:flex-row items-center gap-6 my-auto py-2">
                  <div className="h-36 w-36 sm:h-44 sm:w-44 rounded-2xl border-2 border-[#FFD700] bg-neutral-100 flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
                    {currentPlayer.image_url ? (
                      <img
                        src={currentPlayer.image_url}
                        alt={currentPlayer.player_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <User className="h-20 w-20 text-neutral-300" />
                    )}
                  </div>

                  <div className="flex-1 text-center sm:text-left space-y-2">
                    <p className="text-xs font-extrabold uppercase tracking-widest text-neutral-500">
                      {currentPlayer.role} • {currentPlayer.nationality}
                    </p>
                    <h2 className="text-2xl sm:text-4xl font-black text-neutral-900 tracking-tight">
                      {currentPlayer.player_name}
                    </h2>

                    <div className="flex flex-wrap justify-center sm:justify-start gap-3 pt-1 text-xs">
                      <div className="bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-1.5">
                        <span className="text-neutral-500">Base Price:</span>{' '}
                        <span className="font-mono-num font-extrabold text-neutral-900">
                          {formatCurrencyLakhs(currentPlayer.base_price_lakhs)}
                        </span>
                      </div>
                      {currentPlayer.stats?.matches && (
                        <div className="bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-1.5">
                          <span className="text-neutral-500">Matches:</span>{' '}
                          <span className="font-mono-num font-bold">{currentPlayer.stats.matches}</span>
                        </div>
                      )}
                      {currentPlayer.stats?.runs && (
                        <div className="bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-1.5">
                          <span className="text-neutral-500">Runs:</span>{' '}
                          <span className="font-mono-num font-bold">{currentPlayer.stats.runs}</span>
                        </div>
                      )}
                      {currentPlayer.stats?.wickets && (
                        <div className="bg-neutral-50 border border-neutral-200 rounded-xl px-3 py-1.5">
                          <span className="text-neutral-500">Wickets:</span>{' '}
                          <span className="font-mono-num font-bold">{currentPlayer.stats.wickets}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Current Highest Bid Box */}
                <div className="mt-5 rounded-2xl bg-neutral-900 text-white p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                      {hasHighestBidder ? 'Current Highest Bid' : 'Opening Bid (Base Price)'}
                    </p>
                    <p className="text-3xl sm:text-4xl font-mono-num font-black text-[#FFD700] mt-0.5">
                      {formatCurrencyLakhs(room.current_bid_lakhs)}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    {room.highest_bidder_team_code ? (
                      <>
                        <div className="text-right">
                          <p className="text-[11px] uppercase tracking-wider text-neutral-400 font-bold">
                            Highest Bidder
                          </p>
                          <p className="font-extrabold text-base text-white">
                            {teams.find((t) => t.team_code === room.highest_bidder_team_code)?.team_name}
                          </p>
                        </div>
                        <TeamBadge teamCode={room.highest_bidder_team_code} size="lg" />
                      </>
                    ) : (
                      <span className="px-3 py-1.5 rounded-xl bg-neutral-800 text-neutral-300 text-xs font-bold">
                        No bids yet — Open at base price
                      </span>
                    )}
                  </div>
                </div>
              </>
            ) : (
              /* Between Players / SOLD or UNSOLD Animation Card */
              <div className="my-auto py-8 text-center space-y-4">
                {room.last_result ? (
                  <div className="animate-hammer space-y-4">
                    <div
                      className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-black uppercase tracking-widest ${
                        room.last_result.type === 'SOLD'
                          ? 'bg-[#FFD700] text-neutral-900'
                          : room.last_result.type === 'REVERSED'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-neutral-900 text-white'
                      }`}
                    >
                      {room.last_result.type === 'SOLD' ? (
                        <CheckCircle2 className="h-5 w-5" />
                      ) : (
                        <XCircle className="h-5 w-5" />
                      )}
                      {room.last_result.type}
                    </div>
                    <h2 className="text-3xl sm:text-4xl font-black text-neutral-900">
                      {room.last_result.player_name}
                    </h2>
                    {room.last_result.type === 'SOLD' && room.last_result.team_code && (
                      <div className="inline-flex flex-col items-center gap-2 bg-[#FFFDF0] border-2 border-[#FFD700] rounded-2xl px-8 py-5 shadow-sm">
                        <TeamBadge teamCode={room.last_result.team_code} size="lg" />
                        <p className="font-extrabold text-lg text-neutral-900">
                          Sold to {room.last_result.team_name}
                        </p>
                        {room.last_result.participant_name && (
                          <p className="text-xs font-semibold text-neutral-500">
                            Bidder: {room.last_result.participant_name}
                          </p>
                        )}
                        <p className="text-2xl font-mono-num font-black text-neutral-900 bg-[#FFD700] px-4 py-1 rounded-xl">
                          {formatCurrencyLakhs(room.last_result.price_lakhs)}
                        </p>
                      </div>
                    )}
                    {room.last_result.type === 'UNSOLD' && (
                      <p className="text-sm text-neutral-500">
                        No franchise placed a bid. Host can re-auction later.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-lg font-extrabold text-neutral-900">Preparing Next Player...</p>
                    <p className="text-sm text-neutral-500">
                      {approvedQueueCount} player(s) remaining in the approved queue.
                    </p>
                  </div>
                )}

                {isHost && (
                  <div className="pt-4 flex flex-wrap justify-center gap-2">
                    {approvedQueueCount > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          runHostAction(async () => {
                            const snap = await api.nextPlayer(room.id, session.hostToken!);
                            onSnapshotUpdate(snap);
                          })
                        }
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-extrabold text-xs uppercase cursor-pointer"
                      >
                        <SkipForward className="h-4 w-4" /> Present Next Player Now
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          runHostAction(async () => {
                            const snap = await api.completeAuction(room.id, session.hostToken!);
                            onSnapshotUpdate(snap);
                          })
                        }
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-900 text-[#FFD700] font-extrabold text-xs uppercase cursor-pointer"
                      >
                        <Flag className="h-4 w-4" /> Finish & View Final Squads
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* BOTTOM SECTION: BID CONTROLS */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                {myTeam ? `Bidding as ${myTeam.team_code}` : 'Auction Floor'}
              </p>
              {currentPlayer ? (
                <p className="text-sm font-bold text-neutral-900 mt-0.5">
                  Current: <span className="font-mono-num">{formatCurrencyLakhs(room.current_bid_lakhs)}</span> •
                  Next Bid:{' '}
                  <span className="font-mono-num bg-[#FFF9D6] px-1.5 py-0.5 rounded font-black">
                    {formatCurrencyLakhs(nextMinBidLakhs)}
                  </span>
                </p>
              ) : (
                <p className="text-sm text-neutral-500">Waiting for next player...</p>
              )}
              {!bidEligibility.allowed && (
                <p className="text-xs font-semibold text-amber-700 mt-1">{bidEligibility.reason}</p>
              )}
            </div>

            {myTeam && (
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <input
                  type="number"
                  min={nextMinBidLakhs}
                  step={5}
                  disabled={!bidEligibility.allowed || bidding}
                  value={customBidLakhs}
                  onChange={(e) => setCustomBidLakhs(e.target.value)}
                  placeholder={`Jump (${nextMinBidLakhs}L+)`}
                  className="w-28 rounded-xl border border-neutral-300 px-3 py-3 text-xs font-mono-num font-bold disabled:bg-neutral-100"
                />
                <button
                  type="button"
                  disabled={!bidEligibility.allowed || bidding}
                  onClick={() =>
                    handleBid(customBidLakhs ? parseInt(customBidLakhs, 10) : nextMinBidLakhs)
                  }
                  className="flex-1 sm:flex-none px-7 py-3.5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] disabled:bg-neutral-200 disabled:text-neutral-400 text-neutral-900 font-black text-sm uppercase tracking-wider shadow-sm transition cursor-pointer"
                >
                  {bidding
                    ? 'Placing...'
                    : `BID ${formatCurrencyLakhs(
                        customBidLakhs ? Math.max(nextMinBidLakhs, parseInt(customBidLakhs, 10) || 0) : nextMinBidLakhs
                      )}`}
                </button>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT SECTION: BID HISTORY & HOST CONTROLS */}
        <section className="lg:col-span-3 flex flex-col gap-4 max-h-[calc(100vh-12rem)]">
          {/* Host Control Panel */}
          {isHost && (
            <div className="bg-white rounded-2xl border border-[#FFD700] shadow-sm p-3.5 space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-neutral-900">
                Host Auction Controls
              </h2>
              <div className="grid grid-cols-2 gap-2">
                {room.status === 'LIVE' ? (
                  <button
                    type="button"
                    onClick={() =>
                      runHostAction(async () => {
                        const snap = await api.pauseAuction(room.id, session.hostToken!);
                        onSnapshotUpdate(snap);
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer"
                  >
                    <Pause className="h-3.5 w-3.5" /> Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      runHostAction(async () => {
                        const snap = await api.resumeAuction(room.id, session.hostToken!);
                        onSnapshotUpdate(snap);
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#FFD700] text-neutral-900 text-xs font-bold cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" /> Resume
                  </button>
                )}

                <button
                  type="button"
                  disabled={!currentPlayer}
                  onClick={() =>
                    runHostAction(async () => {
                      const res = await api.settlePlayer(room.id, session.hostToken!, 'SKIPPED');
                      onSnapshotUpdate(res.snapshot);
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-neutral-200 hover:bg-neutral-50 disabled:opacity-40 text-xs font-bold cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" /> Skip
                </button>

                <button
                  type="button"
                  disabled={!currentPlayer || !hasHighestBidder}
                  onClick={() =>
                    runHostAction(async () => {
                      const res = await api.settlePlayer(room.id, session.hostToken!, 'SOLD');
                      onSnapshotUpdate(res.snapshot);
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] disabled:opacity-40 text-neutral-900 text-xs font-extrabold cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Mark SOLD
                </button>

                <button
                  type="button"
                  disabled={!currentPlayer}
                  onClick={() =>
                    runHostAction(async () => {
                      const res = await api.settlePlayer(room.id, session.hostToken!, 'UNSOLD');
                      onSnapshotUpdate(res.snapshot);
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-neutral-300 hover:bg-neutral-50 disabled:opacity-40 text-xs font-bold cursor-pointer"
                >
                  <XCircle className="h-3.5 w-3.5" /> Mark UNSOLD
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setHostModal(hostModal === 'UNSOLD' ? 'NONE' : 'UNSOLD')}
                  className="py-1.5 px-2 rounded-lg border border-neutral-200 hover:border-[#FFD700] text-[11px] font-bold cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3 inline mr-1" />
                  Unsold ({unsoldOrSkippedPlayers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHostModal(hostModal === 'REVERSE' ? 'NONE' : 'REVERSE')}
                  className="py-1.5 px-2 rounded-lg border border-neutral-200 hover:border-[#FFD700] text-[11px] font-bold cursor-pointer"
                >
                  <Undo2 className="h-3 w-3 inline mr-1" />
                  Reverse
                </button>
                <button
                  type="button"
                  disabled={Boolean(currentPlayer)}
                  onClick={() =>
                    runHostAction(async () => {
                      const snap = await api.completeAuction(room.id, session.hostToken!);
                      onSnapshotUpdate(snap);
                    })
                  }
                  className="py-1.5 px-2 rounded-lg bg-neutral-900 text-[#FFD700] disabled:opacity-40 text-[11px] font-bold cursor-pointer"
                >
                  End Auction
                </button>
              </div>

              {/* Re-auction Unsold Drawer */}
              {hostModal === 'UNSOLD' && (
                <div className="pt-2 border-t border-neutral-100 max-h-40 overflow-y-auto space-y-1.5">
                  {unsoldOrSkippedPlayers.length === 0 ? (
                    <p className="text-[11px] text-neutral-500">No unsold/skipped players.</p>
                  ) : (
                    unsoldOrSkippedPlayers.map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-xs bg-neutral-50 px-2 py-1.5 rounded-lg">
                        <span className="font-bold truncate">{p.player_name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            runHostAction(async () => {
                              const snap = await api.reAuctionPlayer(
                                room.id,
                                session.hostToken!,
                                p.id,
                                !currentPlayer
                              );
                              onSnapshotUpdate(snap);
                              setHostModal('NONE');
                            })
                          }
                          className="px-2 py-0.5 rounded bg-[#FFD700] text-neutral-900 font-bold text-[10px] cursor-pointer"
                        >
                          Re-Auction
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Logged Purchase Reversal Drawer */}
              {hostModal === 'REVERSE' && (
                <div className="pt-2 border-t border-neutral-100 space-y-2">
                  <select
                    value={reverseTargetId}
                    onChange={(e) => setReverseTargetId(e.target.value)}
                    className="w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="">Select completed sale to reverse...</option>
                    {activePurchases.map((pu) => (
                      <option key={pu.id} value={pu.id}>
                        {pu.player_name} → {pu.team_code} ({formatCurrencyLakhs(pu.purchase_price_lakhs)})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={reverseReason}
                    onChange={(e) => setReverseReason(e.target.value)}
                    placeholder="Reason for reversal (logged)..."
                    className="w-full rounded-lg border border-neutral-300 px-2 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!reverseTargetId || !reverseReason.trim()}
                    onClick={() =>
                      runHostAction(async () => {
                        const snap = await api.reversePurchase(
                          room.id,
                          session.hostToken!,
                          reverseTargetId,
                          reverseReason
                        );
                        onSnapshotUpdate(snap);
                        setReverseTargetId('');
                        setReverseReason('');
                        setHostModal('NONE');
                      })
                    }
                    className="w-full py-1.5 rounded-lg bg-red-600 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                  >
                    Confirm Logged Reversal
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Live Bidding History */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-3.5 flex-1 flex flex-col min-h-[220px] overflow-hidden">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500 mb-2">
              Live Bidding History
            </h2>
            <div className="space-y-1.5 overflow-y-auto flex-1 pr-1">
              {current_bids.length === 0 ? (
                <p className="text-xs text-neutral-400 py-4 text-center">No bids placed for this player yet.</p>
              ) : (
                current_bids.map((b, idx) => (
                  <div
                    key={b.id}
                    className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs border ${
                      idx === 0
                        ? 'bg-[#FFF9D6] border-[#FFD700] font-bold'
                        : 'bg-neutral-50 border-neutral-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <TeamBadge teamCode={b.team_code} size="xs" />
                      <span className="truncate text-neutral-800">{b.participant_name}</span>
                    </div>
                    <span className="font-mono-num font-black text-neutral-900">
                      {formatCurrencyLakhs(b.amount_lakhs)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Recent Auction Feed */}
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-3.5 h-48 flex flex-col overflow-hidden">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500 mb-2">
              Auction Feed
            </h2>
            <div className="space-y-1.5 overflow-y-auto flex-1 pr-1 text-[11px] text-neutral-600">
              {events.slice(0, 20).map((ev) => (
                <div key={ev.id} className="border-b border-neutral-100 pb-1">
                  <span className="font-bold text-neutral-800">{ev.event_type.replace(/_/g, ' ')}:</span>{' '}
                  {ev.message}
                </div>
              ))}
            </div>
          </div>
        </section>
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
