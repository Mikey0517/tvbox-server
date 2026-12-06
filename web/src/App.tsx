import { useEffect } from 'react';
import { useRoute } from './router';
import { Detail } from './pages/Detail';
import { Home } from './pages/Home';
import { Player } from './pages/Player';
import { Search } from './pages/Search';
import { installSpatialNav } from './spatialNav';
import { ToastHost } from './toast';

/** 页面切换：hash 路由，四个页面各自接管整屏。 */
export function App(): JSX.Element {
  const route = useRoute();

  useEffect(() => {
    installSpatialNav();
  }, []);

  return (
    <>
      {route.name === 'home' ? <Home /> : null}
      {route.name === 'search' ? <Search keyword={route.q} /> : null}
      {route.name === 'detail' ? <Detail id={route.id} /> : null}
      {route.name === 'play' ? (
        <Player id={route.id} line={route.line} ep={route.ep} />
      ) : null}
      <ToastHost />
    </>
  );
}
