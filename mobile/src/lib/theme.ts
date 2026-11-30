import { useColorScheme } from 'react-native';

const light = {
  bg: '#f6f7f9',
  surface: '#ffffff',
  text: '#14181f',
  muted: '#5b6472',
  line: '#e2e5ea',
  grid: 'rgba(20,24,31,0.07)',
  accent: '#1f5fae',
  accentText: '#ffffff',
  ok: '#1b7a46',
  okBg: '#e5f4ea',
  bad: '#b42318',
  badBg: '#fdecea',
  sensors: ['#2563eb', '#7c3aed', '#d97706'],
  band: 'rgba(27,122,70,0.09)',
  limit: 'rgba(27,122,70,0.55)',
  excFill: 'rgba(180,35,24,0.13)',
  gapFill: 'rgba(91,100,114,0.18)',
  dim: 'rgba(246,247,249,0.75)',
};

const dark: typeof light = {
  bg: '#111418',
  surface: '#1a1e24',
  text: '#e8eaee',
  muted: '#98a1ae',
  line: '#2b313a',
  grid: 'rgba(232,234,238,0.07)',
  accent: '#6ea8f7',
  accentText: '#0d1117',
  ok: '#5cc98a',
  okBg: 'rgba(92,201,138,0.13)',
  bad: '#f48a7f',
  badBg: 'rgba(244,138,127,0.13)',
  sensors: ['#60a5fa', '#a78bfa', '#fbbf24'],
  band: 'rgba(92,201,138,0.08)',
  limit: 'rgba(92,201,138,0.5)',
  excFill: 'rgba(244,138,127,0.17)',
  gapFill: 'rgba(152,161,174,0.18)',
  dim: 'rgba(17,20,24,0.75)',
};

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);
