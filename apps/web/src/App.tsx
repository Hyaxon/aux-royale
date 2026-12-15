import { normalizeLobbyCode } from '@song-showdowns/shared';
import { HomePage } from './pages/HomePage';
import { LobbyPage } from './pages/LobbyPage';
import { usePath } from './router';

export function App() {
  const path = usePath();
  const code = normalizeLobbyCode(path.slice(1));
  return code ? <LobbyPage key={code} code={code} /> : <HomePage />;
}
