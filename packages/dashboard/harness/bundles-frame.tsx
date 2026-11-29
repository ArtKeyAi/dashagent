// The frame side of the bundles harness (`bundles.html`): the real runtime, then one page with BundleView, or with
// DocumentView when `?doc=<path>` names a file. It imports only what a real dashboard may.
import '../src/kit.css';
import { BundleView, DocumentView, Page } from '@dashagent/dashboard';
import { mount } from '../src/runtime';

const query = new URLSearchParams(location.search);
const doc = query.get('doc');

function BundlesApp() {
  return <Page>{doc ? <DocumentView path={doc} /> : <BundleView bundle={query.get('bundle') ?? 'posts'} item={query.get('item') ?? ''} />}</Page>;
}

mount(BundlesApp);
