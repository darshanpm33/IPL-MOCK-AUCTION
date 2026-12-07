import { useState } from 'react';
import { Gavel, Users, ArrowRight, RotateCcw, ShieldCheck, Zap, Trophy } from 'lucide-react';
import type { SessionAuth } from '@/services/api';

interface LandingPageProps {
  savedSession: SessionAuth | null;
  onCreateAuction: (hostName: string, roomName: string) => Promise<void>;
  onJoinAuction: (roomCode: string, displayName: string) => Promise<void>;
  onResumeSession: () => Promise<void>;
  onClearSession: () => void;
  error: string | null;
}

export function LandingPage({
  savedSession,
  onCreateAuction,
  onJoinAuction,
  onResumeSession,
  onClearSession,
  error,
}: LandingPageProps) {
  const [mode, setMode] = useState<'CHOICE' | 'CREATE' | 'JOIN'>('CHOICE');
  const [hostName, setHostName] = useState('');
  const [roomName, setRoomName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await onCreateAuction(hostName, roomName);
    } finally {
      setLoading(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await onJoinAuction(roomCode.toUpperCase(), displayName);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-neutral-900 flex flex-col">
      {/* Top Navbar */}
      <header className="border-b border-neutral-200 bg-white sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#FFD700] flex items-center justify-center shadow-sm">
              <Gavel className="h-5 w-5 text-neutral-900" />
            </div>
            <div>
              <span className="font-black tracking-tight text-lg text-neutral-900">IPL MOCK AUCTION</span>
              <span className="hidden sm:inline-block ml-2 text-xs font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600">
                REAL-TIME MULTIPLAYER
              </span>
            </div>
          </div>
          <div className="text-xs font-medium text-neutral-500 hidden sm:flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#D4AF37]" /> Server-Authoritative Timer
            </span>
            <span className="flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-[#D4AF37]" /> Live Multi-Device Sync
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16">
        {/* Hero */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFF9D6] border border-[#FFD700] text-neutral-900 text-xs font-bold uppercase tracking-wider mb-4">
            <Trophy className="h-3.5 w-3.5" /> Official-Style Franchise Auction Room
          </div>
          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-neutral-900 mb-4">
            Run a Real-Time <span className="bg-[#FFD700] px-2 rounded-md">IPL Auction</span> With Friends
          </h1>
          <p className="text-neutral-600 text-base sm:text-lg">
            Create a private auction room as Host or join with a room code to claim one of the 10 IPL franchises,
            manage purses, and bid live.
          </p>
        </div>

        {error && (
          <div className="max-w-2xl mx-auto mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {error}
          </div>
        )}

        {/* Saved Session Banner */}
        {savedSession && (
          <div className="max-w-2xl mx-auto mb-8 rounded-2xl border border-[#FFD700] bg-[#FFFDF0] p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-neutral-500">Previous Session Found</p>
              <p className="font-bold text-neutral-900 mt-0.5">
                Room <span className="font-mono-num bg-[#FFD700] px-1.5 py-0.5 rounded">{savedSession.roomCode}</span>{' '}
                as <span className="underline">{savedSession.displayName}</span> ({savedSession.role})
              </p>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onResumeSession}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#FFD700] hover:bg-[#F5CC00] text-neutral-900 font-bold text-sm transition cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" /> Resume
              </button>
              <button
                type="button"
                onClick={onClearSession}
                className="px-3 py-2 rounded-xl border border-neutral-200 hover:bg-neutral-100 text-neutral-600 font-semibold text-sm transition cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Main Workflow Selector or Active Form */}
        {mode === 'CHOICE' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto">
            {/* CREATE AUCTION */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm hover:shadow-md hover:border-[#FFD700] transition flex flex-col justify-between">
              <div>
                <div className="h-12 w-12 rounded-xl bg-[#FFD700] flex items-center justify-center mb-5">
                  <Gavel className="h-6 w-6 text-neutral-900" />
                </div>
                <h2 className="text-2xl font-extrabold text-neutral-900 mb-2">CREATE AUCTION</h2>
                <p className="text-neutral-600 text-sm leading-relaxed mb-6">
                  Start a private auction room as the Host. Generate a unique room code, verify team purses & existing
                  squads, upload your auction player pool, configure timers, and run the live auction.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMode('CREATE')}
                className="w-full py-3.5 px-5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-extrabold text-sm tracking-wide uppercase flex items-center justify-center gap-2 transition shadow-sm cursor-pointer"
              >
                Create Auction Room <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            {/* JOIN AUCTION */}
            <div className="rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm hover:shadow-md hover:border-[#FFD700] transition flex flex-col justify-between">
              <div>
                <div className="h-12 w-12 rounded-xl bg-neutral-900 flex items-center justify-center mb-5">
                  <Users className="h-6 w-6 text-[#FFD700]" />
                </div>
                <h2 className="text-2xl font-extrabold text-neutral-900 mb-2">JOIN AUCTION</h2>
                <p className="text-neutral-600 text-sm leading-relaxed mb-6">
                  Enter a room joining code shared by your Host, pick one of the 10 IPL franchises in the waiting
                  lobby, and compete in real-time bidding wars.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMode('JOIN')}
                className="w-full py-3.5 px-5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] text-neutral-900 font-extrabold text-sm tracking-wide uppercase flex items-center justify-center gap-2 transition shadow-sm cursor-pointer"
              >
                Join With Room Code <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {mode === 'CREATE' && (
          <div className="max-w-lg mx-auto rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm">
            <div className="flex items-center justify-between mb-6">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">Host Workflow</span>
                <h2 className="text-2xl font-extrabold text-neutral-900">Create Auction Room</h2>
              </div>
              <button
                type="button"
                onClick={() => setMode('CHOICE')}
                className="text-sm font-semibold text-neutral-500 hover:text-neutral-900 cursor-pointer"
              >
                ← Back
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-neutral-800 mb-1.5">Host Display Name</label>
                <input
                  type="text"
                  required
                  value={hostName}
                  onChange={(e) => setHostName(e.target.value)}
                  placeholder="e.g. Darshan (Auctioneer)"
                  className="w-full rounded-xl border border-neutral-300 px-4 py-2.5 text-sm focus:outline-none focus:border-[#FFD700] focus:ring-2 focus:ring-[#FFD700]/40"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-800 mb-1.5">Auction / Room Name</label>
                <input
                  type="text"
                  required
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="e.g. IPL 2026 Mega Mock Auction"
                  className="w-full rounded-xl border border-neutral-300 px-4 py-2.5 text-sm focus:outline-none focus:border-[#FFD700] focus:ring-2 focus:ring-[#FFD700]/40"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] disabled:opacity-60 text-neutral-900 font-extrabold text-sm uppercase tracking-wide transition cursor-pointer"
              >
                {loading ? 'Creating Room...' : 'Create Private Room & Generate Code'}
              </button>
            </form>
          </div>
        )}

        {mode === 'JOIN' && (
          <div className="max-w-lg mx-auto rounded-2xl border border-neutral-200 bg-white p-7 shadow-sm">
            <div className="flex items-center justify-between mb-6">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">Participant Workflow</span>
                <h2 className="text-2xl font-extrabold text-neutral-900">Join Auction Room</h2>
              </div>
              <button
                type="button"
                onClick={() => setMode('CHOICE')}
                className="text-sm font-semibold text-neutral-500 hover:text-neutral-900 cursor-pointer"
              >
                ← Back
              </button>
            </div>
            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-neutral-800 mb-1.5">Room Joining Code</label>
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="e.g. IPL84K"
                  className="w-full rounded-xl border border-neutral-300 px-4 py-2.5 text-base font-mono-num font-bold tracking-widest uppercase focus:outline-none focus:border-[#FFD700] focus:ring-2 focus:ring-[#FFD700]/40"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-800 mb-1.5">Your Display Name</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Rahul"
                  className="w-full rounded-xl border border-neutral-300 px-4 py-2.5 text-sm focus:outline-none focus:border-[#FFD700] focus:ring-2 focus:ring-[#FFD700]/40"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-5 rounded-xl bg-[#FFD700] hover:bg-[#F2C800] disabled:opacity-60 text-neutral-900 font-extrabold text-sm uppercase tracking-wide transition cursor-pointer"
              >
                {loading ? 'Validating Code...' : 'Enter Waiting Lobby'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
