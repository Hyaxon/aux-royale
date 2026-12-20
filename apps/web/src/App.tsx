import { normalizeLobbyCode } from '@aux-royale/shared';
import { HomePage } from './pages/HomePage';
import { LobbyPage } from './pages/LobbyPage';
import { TvPage } from './pages/TvPage';
import { usePath } from './router';

export function App() {
  const path = usePath();
  // /CODE is a lobby; /CODE/tv is that lobby's TV mode.
  const [first = '', second] = path.slice(1).split('/');
  const code = normalizeLobbyCode(first);
  if (code && second === 'tv') return <TvPage key={code} code={code} />;
  return code && !second ? <LobbyPage key={code} code={code} /> : <HomePage />;
}
