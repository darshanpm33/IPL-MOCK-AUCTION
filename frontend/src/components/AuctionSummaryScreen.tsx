import { Download, ArrowLeft, Trophy, Users, Wallet, Award } from 'lucide-react';
import type { RoomSnapshot } from '@shared/types';
import { formatCurrencyLakhs } from '@shared/iplTeams';
import { exportAuctionReport } from '@/lib/excelUtils';
import { TeamBadge } from './TeamBadge';

interface AuctionSummaryScreenProps {
  snapshot: RoomSnapshot;
  canReturnToLive: boolean;
  onReturnToLive: () => void;
  onLeave: () => void;
}

export function AuctionSummaryScreen({
  snapshot,
  canReturnToLive,
  onReturnToLive,
  onLeave,
}: AuctionSummaryScreenProps) {
  const { room, teams, existing_squad_players, auction_players, purchases } = snapshot;

  const activePurchases = purchases.filter((p) => !p.is_reversed);
  const totalAuctioned = auction_players.filter(
    (p) => p.status === 'SOLD' || p.status === 'UNSOLD' || p.status === 'SKIPPED'
  ).length;
  const totalSold = activePurchases.length;
  const totalUnsold = auction_players.filter((p) => p.status === 'UNSOLD').length;

  const highestPurchase = activePurchases.reduce(
    (best, p) => (!best || p.purchase_price_lakhs > best.purchase_price_lakhs ? p : best),
    null as (typeof activePurchases)[number] | null
  );

  const totalSpendingLakhs = activePurchases.reduce((sum, p) => sum + p.purchase_price_lakhs, 0);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="bg-white border-b border-neutral-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#FFD700] flex items-center justify-center">
              <Trophy className="h-5 w-5 text-neutral-900" />
            </div>
            <div>
              <h1 className="font-black text-lg text-neutral-900">{room.room_name} — Final Squads & Summary</h1>
              <p className="text-xs text-neutral-500">
                Room Code: <span className="font-mono-num font-bold">{room.room_code}</span> • Status: {room.status}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportAuctionReport(snapshot, 'csv')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 bg-white hover:border-[#FFD700] text-xs font-bold cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => exportAuctionReport(snapshot, 'xlsx')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 text-xs font-extrabold uppercase cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export Excel (.xlsx)
            </button>
            {canReturnToLive && (
              <button
                type="button"
                onClick={onReturnToLive}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Auction
              </button>
            )}
            <button
              type="button"
              onClick={onLeave}
              className="px-3.5 py-2 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-bold cursor-pointer"
            >
              Exit
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Top Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-neutral-200 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase">
              <Users className="h-4 w-4 text-[#D4AF37]" /> Players Auctioned
            </div>
            <p className="text-2xl font-mono-num font-black mt-1">{totalAuctioned}</p>
            <p className="text-xs text-neutral-500 mt-0.5">
              {totalSold} Sold • {totalUnsold} Unsold
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase">
              <Wallet className="h-4 w-4 text-[#D4AF37]" /> Total Spending
            </div>
            <p className="text-2xl font-mono-num font-black mt-1">
              {formatCurrencyLakhs(totalSpendingLakhs, true)}
            </p>
            <p className="text-xs text-neutral-500 mt-0.5">Across {totalSold} purchases</p>
          </div>

          <div className="bg-white rounded-2xl border border-[#FFD700] bg-[#FFFDF2] p-4 shadow-sm col-span-2">
            <div className="flex items-center gap-2 text-xs font-bold text-neutral-600 uppercase">
              <Award className="h-4 w-4 text-neutral-900" /> Highest-Priced Player
            </div>
            {highestPurchase ? (
              <div className="flex items-center justify-between mt-1">
                <div>
                  <p className="text-xl font-black text-neutral-900">{highestPurchase.player_name}</p>
                  <p className="text-xs text-neutral-600">
                    Sold to {highestPurchase.team_code} ({highestPurchase.player_role})
                  </p>
                </div>
                <span className="text-2xl font-mono-num font-black bg-[#FFD700] px-3 py-1 rounded-xl">
                  {formatCurrencyLakhs(highestPurchase.purchase_price_lakhs)}
                </span>
              </div>
            ) : (
              <p className="text-sm text-neutral-500 mt-1">No players sold yet.</p>
            )}
          </div>
        </div>

        {/* All 10 Teams Squad Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {teams.map((t) => {
            const teamExisting = existing_squad_players.filter((p) => p.team_code === t.team_code);
            const teamPurchased = activePurchases.filter((p) => p.team_code === t.team_code);
            const totalSpent = t.initial_purse_lakhs - t.remaining_purse_lakhs;
            const totalOverseas = t.existing_overseas_count + t.purchased_overseas_count;
            const totalIndian = t.total_squad_size - totalOverseas;
            const mostExpensive = teamPurchased.reduce(
              (best, p) => (!best || p.purchase_price_lakhs > best.purchase_price_lakhs ? p : best),
              null as (typeof teamPurchased)[number] | null
            );

            return (
              <div key={t.team_code} className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <TeamBadge teamCode={t.team_code} size="md" />
                    <div>
                      <h3 className="font-extrabold text-base text-neutral-900">{t.team_name}</h3>
                      <p className="text-xs text-neutral-500">
                        Owner: <span className="font-semibold text-neutral-700">{t.owner_display_name || 'Unclaimed'}</span>
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] uppercase font-bold text-neutral-400">Remaining Purse</p>
                    <p className="text-lg font-mono-num font-black text-neutral-900">
                      {formatCurrencyLakhs(t.remaining_purse_lakhs, true)}
                    </p>
                  </div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-4 gap-2 text-center bg-neutral-50 rounded-xl p-2.5 text-xs">
                  <div>
                    <p className="text-neutral-500 text-[10px] uppercase font-bold">Squad</p>
                    <p className="font-mono-num font-extrabold">{t.total_squad_size}/{t.max_squad_size}</p>
                  </div>
                  <div>
                    <p className="text-neutral-500 text-[10px] uppercase font-bold">IND / OS</p>
                    <p className="font-mono-num font-extrabold">
                      {totalIndian} / {totalOverseas}
                    </p>
                  </div>
                  <div>
                    <p className="text-neutral-500 text-[10px] uppercase font-bold">Open Slots</p>
                    <p className="font-mono-num font-extrabold">
                      {t.available_slots} ({t.available_overseas_slots} OS)
                    </p>
                  </div>
                  <div>
                    <p className="text-neutral-500 text-[10px] uppercase font-bold">Spent</p>
                    <p className="font-mono-num font-extrabold">{formatCurrencyLakhs(totalSpent, true)}</p>
                  </div>
                </div>

                {mostExpensive && (
                  <div className="text-xs bg-[#FFFDF0] border border-[#FFD700] rounded-xl px-3 py-2 flex justify-between items-center">
                    <span className="font-semibold text-neutral-700">
                      Top Buy: <strong>{mostExpensive.player_name}</strong>
                    </span>
                    <span className="font-mono-num font-black">
                      {formatCurrencyLakhs(mostExpensive.purchase_price_lakhs)}
                    </span>
                  </div>
                )}

                {/* Purchased Players (Category 3) */}
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500 mb-1.5">
                    Purchased in Auction ({teamPurchased.length})
                  </h4>
                  {teamPurchased.length === 0 ? (
                    <p className="text-xs text-neutral-400">No players purchased in auction.</p>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {teamPurchased.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between text-xs bg-neutral-50 rounded-lg px-2.5 py-1.5"
                        >
                          <span>
                            <strong>{p.player_name}</strong>{' '}
                            <span className="text-neutral-500">
                              ({p.player_role}{p.is_overseas ? ', OS' : ''})
                            </span>
                          </span>
                          <span className="font-mono-num font-bold bg-[#FFF9D6] px-2 py-0.5 rounded">
                            {formatCurrencyLakhs(p.purchase_price_lakhs)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Existing Squad Players (Category 1) */}
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-neutral-500 mb-1">
                    Existing Squad ({t.existing_squad_count})
                  </h4>
                  {teamExisting.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {teamExisting.map((e) => (
                        <span
                          key={e.id}
                          className="text-[11px] bg-white border border-neutral-200 rounded-lg px-2 py-0.5"
                        >
                          {e.player_name}
                          {e.is_overseas ? ' *' : ''}
                          {e.is_traded ? ' (T)' : ''}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-neutral-400">
                      {t.existing_squad_count} retained/existing squad players (count tracked).
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}

