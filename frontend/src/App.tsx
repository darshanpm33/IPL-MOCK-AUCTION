import { useState } from 'react';
import { useAuctionRoom } from '@/hooks/useAuctionRoom';
import { LandingPage } from '@/components/LandingPage';
import { LobbyDashboard } from '@/components/LobbyDashboard';
import { LiveAuctionScreen } from '@/components/LiveAuctionScreen';
import { AuctionSummaryScreen } from '@/components/AuctionSummaryScreen';

export function App() {
  const {
    savedSession,
    session,
    snapshot,
    isConnected,
    serverOffsetMs,
    landingError,
    applySnapshot,
    createAuction,
    joinAuction,
    resumeSession,
    leaveRoom,
    clearSavedSession,
    placeBidSocket,
  } = useAuctionRoom();

  const [viewOverride, setViewOverride] = useState<'NONE' | 'SUMMARY'>('NONE');

  const handleLeave = () => {
    leaveRoom();
    setViewOverride('NONE');
  };

  if (!session || !snapshot) {
    return (
      <LandingPage
        savedSession={savedSession}
        onCreateAuction={async (host, room) => {
          await createAuction(host, room);
          setViewOverride('NONE');
        }}
        onJoinAuction={async (code, name) => {
          await joinAuction(code, name);
          setViewOverride('NONE');
        }}
        onResumeSession={async () => {
          await resumeSession();
          setViewOverride('NONE');
        }}
        onClearSession={clearSavedSession}
        error={landingError}
      />
    );
  }

  if (snapshot.room.status === 'COMPLETED' || viewOverride === 'SUMMARY') {
    return (
      <AuctionSummaryScreen
        snapshot={snapshot}
        canReturnToLive={snapshot.room.status !== 'COMPLETED'}
        onReturnToLive={() => setViewOverride('NONE')}
        onLeave={handleLeave}
      />
    );
  }

  if (snapshot.room.status === 'LOBBY') {
    return (
      <LobbyDashboard
        snapshot={snapshot}
        session={session}
        isConnected={isConnected}
        onSnapshotUpdate={applySnapshot}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <LiveAuctionScreen
      snapshot={snapshot}
      session={session}
      isConnected={isConnected}
      serverOffsetMs={serverOffsetMs}
      onSnapshotUpdate={applySnapshot}
      onPlaceBidSocket={placeBidSocket}
      onOpenSummary={() => setViewOverride('SUMMARY')}
      onLeave={handleLeave}
    />
  );
}

export default App;
