import type { TeamCode } from '@shared/types';
import { INITIAL_IPL_TEAMS } from '@shared/iplTeams';

interface TeamBadgeProps {
  teamCode: TeamCode;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  xs: 'h-6 w-10 text-[10px] rounded',
  sm: 'h-8 w-12 text-xs rounded-md',
  md: 'h-10 w-14 text-xs rounded-lg',
  lg: 'h-14 w-20 text-base rounded-xl',
};

export function TeamBadge({ teamCode, size = 'md' }: TeamBadgeProps) {
  const team = INITIAL_IPL_TEAMS.find((t) => t.team_code === teamCode);
  const bg = team?.primary_color || '#171717';
  const border = team?.secondary_color || '#FFD700';

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-extrabold tracking-wider uppercase shadow-sm border-2 ${SIZE_CLASSES[size]}`}
      style={{
        backgroundColor: bg,
        borderColor: border,
        color: teamCode === 'CSK' ? '#171717' : '#FFFFFF',
      }}
      title={team?.team_name || teamCode}
    >
      {teamCode}
    </span>
  );
}
