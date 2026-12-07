import { useEffect, useState } from 'react';
import { X, Users, Wallet, ShieldCheck, ShoppingBag } from 'lucide-react';
import type { RoomSnapshot, TeamCode } from '@shared/types';
import { formatCurrencyLakhs } from '@shared/iplTeams';
import { api } from '@/services/api';
import { TeamBadge } from './TeamBadge';

interface TeamSquadModalProps {
  snapshot: RoomSnapshot;
  teamCode: TeamCode | null;
  participantToken: string;
  onClose: () => void;
}

export function TeamSquadModal({ snapshot, teamCode, participantToken, onClose }: TeamSquadModalProps) {
  const [freshSquad, setFreshSquad] = useState<Awaited<ReturnType<typeof api.getTeamSquad>> | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!teamCode) {
      setFreshSquad(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getTeamSquad(snapshot.room.id, teamCode, participantToken)
      .then((res) => {
        if (!cancelled) setFreshSquad(res);
      })
      .catch(() => {
        // Fallback to live snapshot if offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [snapshot.room.id, snapshot.room.updated_at, snapshot.purchases.length, teamCode]);

  if (!teamCode) return null;

  const team = freshSquad?.team || snapshot.teams.find((t) => t.team_code === teamCode);
  if (!team) return null;

  const retainedPlayers =
    freshSquad?.retained_players ||
    snapshot.existing_squad_players.filter((p) => p.team_code === teamCode);

  const purchasedPlayers =
    freshSquad?.purchased_players ||
    snapshot.purchases.filter((p) => !p.is_reversed && p.team_code === teamCode);

  const totalAuctionSpendingLakhs =
    freshSquad?.summary.total_auction_spending_lakhs ??
    team.initial_purse_lakhs - team.remaining_purse_lakhs;

  const overseasCount =
    freshSquad?.summary.overseas_count ??
    team.existing_overseas_count + team.purchased_overseas_count;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl h-full bg-white shadow-2xl border-l border-neutral-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between bg-white">
          <div className="flex items-center gap-3">
            <TeamBadge teamCode={team.team_code} size="md" />
            <div>
              <h2 className="text-lg font-black text-neutral-900 uppercase tracking-tight">
                {team.team_code} SQUAD
              </h2>
              <p className="text-xs text-neutral-500">
                {team.team_name} • Owner:{' '}
                <span className="font-semibold text-neutral-800">
                  {team.owner_display_name || 'Unclaimed'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-neutral-200 hover:bg-neutral-100 text-neutral-600 cursor-pointer"
            aria-label="Close squad drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Squad Summary Bar */}
        <div className="p-4 bg-[#FFFDF2] border-b border-[#FFD700]/60 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div className="bg-white rounded-xl border border-neutral-200 p-2.5">
            <p className="text-[10px] font-bold uppercase text-neutral-500 flex items-center gap-1">
              <Users className="h-3 w-3" /> Total Players
            </p>
            <p className="font-mono-num font-black text-base text-neutral-900 mt-0.5">
              {team.total_squad_size} / {team.max_squad_size}
            </p>
            <p className="text-[10px] text-neutral-500">{team.available_slots} slots open</p>
          </div>

          <div className="bg-white rounded-xl border border-neutral-200 p-2.5">
            <p className="text-[10px] font-bold uppercase text-neutral-500">Overseas</p>
            <p className="font-mono-num font-black text-base text-neutral-900 mt-0.5">
              {overseasCount} / {team.max_overseas}
            </p>
            <p className="text-[10px] text-neutral-500">{team.available_overseas_slots} OS slots open</p>
          </div>

          <div className="bg-white rounded-xl border border-[#FFD700] p-2.5 col-span-2 sm:col-span-1">
            <p className="text-[10px] font-bold uppercase text-neutral-500 flex items-center gap-1">
              <Wallet className="h-3 w-3" /> Remaining Purse
            </p>
            <p className="font-mono-num font-black text-base text-neutral-900 mt-0.5">
              {formatCurrencyLakhs(team.remaining_purse_lakhs, true)}
            </p>
            <p className="text-[10px] text-neutral-600 font-semibold">
              Auction Spent: {formatCurrencyLakhs(totalAuctionSpendingLakhs, true)}
            </p>
          </div>
        </div>

        {/* Scrollable Two-Section Squad List (Names Only — No Photos) */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {loading && !freshSquad && (
            <p className="text-xs text-neutral-400">Syncing latest squad from server...</p>
          )}

          {/* SECTION B: AUCTION PURCHASED PLAYERS */}
          <section>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-900 flex items-center gap-1.5">
                <ShoppingBag className="h-3.5 w-3.5 text-[#D4AF37]" />
                Auction Purchased Players ({purchasedPlayers.length})
              </h3>
              <span className="text-[11px] font-mono-num font-bold text-neutral-600">
                Total: {formatCurrencyLakhs(totalAuctionSpendingLakhs, true)}
              </span>
            </div>

            {purchasedPlayers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 p-4 text-xs text-neutral-500 text-center">
                No players purchased in the auction yet.
              </div>
            ) : (
              <div className="space-y-1.5">
                {purchasedPlayers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border border-[#FFD700]/70 bg-[#FFFDF5] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-extrabold text-neutral-900 truncate">{p.player_name}</span>
                      <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-700 font-semibold text-[10px]">
                        {p.player_role}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                          p.is_overseas
                            ? 'bg-neutral-900 text-[#FFD700]'
                            : 'bg-neutral-200 text-neutral-800'
                        }`}
                      >
                        {p.is_overseas ? 'OS' : 'IND'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[#FFD700] text-neutral-900 font-extrabold text-[10px]">
                        SOLD
                      </span>
                    </div>
                    <span className="font-mono-num font-black text-neutral-900 shrink-0 ml-2">
                      {formatCurrencyLakhs(p.purchase_price_lakhs)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* SECTION A: RETAINED PLAYERS */}
          <section>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-900 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-neutral-700" />
                Retained Players ({retainedPlayers.length})
              </h3>
              <span className="text-[10px] font-semibold text-neutral-500">
                Pre-auction IPL 2027 roster
              </span>
            </div>

            {retainedPlayers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 p-4 text-xs text-neutral-500 text-center">
                No retained player records found for {team.team_code}.
              </div>
            ) : (
              <div className="space-y-1.5">
                {retainedPlayers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border border-neutral-200 bg-white px-3.5 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-neutral-900 truncate">{p.player_name}</span>
                      {p.role && (
                        <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600 text-[10px]">
                          {p.role}
                        </span>
                      )}
                      <span
                        className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                          p.is_overseas
                            ? 'bg-neutral-900 text-[#FFD700]'
                            : 'bg-neutral-100 text-neutral-700'
                        }`}
                      >
                        {p.is_overseas ? '* OS' : 'IND'}
                      </span>
                      {p.is_traded && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FFF9D6] border border-[#FFD700] text-neutral-900 font-bold text-[10px]">
                          (T)
                        </span>
                      )}
                    </div>
                    <span className="font-mono-num font-semibold text-neutral-700 shrink-0 ml-2">
                      {p.salary_lakhs !== null ? formatCurrencyLakhs(p.salary_lakhs) : 'RETAINED'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
