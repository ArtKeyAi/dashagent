import { createService } from './service';
import { connectToParent } from './transport';

const exit = () => process.exit(0);
const channel = connectToParent(exit);
const dispatch = createService({ onShutdown: exit });

channel.onMessage(async (message) => {
  const response = await dispatch(message);
  if (response) {
    channel.send(response);
  } else {
    console.error('[orchestrator] Ignored a message with no request id.');
  }
});

console.log(`[orchestrator] Started, pid ${process.pid}, Node ${process.versions.node}.`);
