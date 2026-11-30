import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

type MarketMethod =
  | 'market.setup'
  | 'market.setSetup'
  | 'market.home'
  | 'market.search'
  | 'market.suite'
  | 'market.reviews'
  | 'market.publisher'
  | 'market.media'
  | 'market.install'
  | 'market.updates'
  | 'market.update'
  | 'market.rate'
  | 'market.publishPreview'
  | 'market.publishers'
  | 'market.createPublisher'
  | 'market.publish'
  | 'market.hideReview';

/** M8: the marketplace (T4a). Stubs until the task lands. */
export function createMarketHandlers(_context: ServiceContext): HandlerGroup<MarketMethod> {
  return {
    'market.setup': () => notBuilt('market.setup'),
    'market.setSetup': () => notBuilt('market.setSetup'),
    'market.home': () => notBuilt('market.home'),
    'market.search': () => notBuilt('market.search'),
    'market.suite': () => notBuilt('market.suite'),
    'market.reviews': () => notBuilt('market.reviews'),
    'market.publisher': () => notBuilt('market.publisher'),
    'market.media': () => notBuilt('market.media'),
    'market.install': () => notBuilt('market.install'),
    'market.updates': () => notBuilt('market.updates'),
    'market.update': () => notBuilt('market.update'),
    'market.rate': () => notBuilt('market.rate'),
    'market.publishPreview': () => notBuilt('market.publishPreview'),
    'market.publishers': () => notBuilt('market.publishers'),
    'market.createPublisher': () => notBuilt('market.createPublisher'),
    'market.publish': () => notBuilt('market.publish'),
    'market.hideReview': () => notBuilt('market.hideReview'),
  };
}
