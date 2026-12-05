// The script public deck pages load.
import { mountAll } from './browser';
import { registerOffline, setUpInstallHint } from './install';

mountAll();
setUpInstallHint();
registerOffline();
