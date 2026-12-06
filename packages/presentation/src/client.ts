// The script public deck pages load.
import { mountAll } from './browser';
import { setUpGuestBook, setUpGuestPhotoLink } from './guestbook-browser';
import { registerOffline, setUpInstallHint } from './install';
import { setUpReminders } from './remind-browser';

mountAll();
setUpInstallHint();
registerOffline();
setUpReminders();
setUpGuestBook();
setUpGuestPhotoLink();
