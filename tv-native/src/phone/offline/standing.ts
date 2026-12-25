// The title's page that stands open without the server (OfflineHome.tsx). When the server is back the app
// starts with that page (../navigation.tsx), and nobody is taken away from what they were reading.
import type {HeroItem} from '../../api';

let page: {who: string; item: HeroItem} | null = null;
export const setStanding = (p: typeof page) => {
  page = p;
};
export const standing = (who: string) => (page?.who === who ? page.item : null);
