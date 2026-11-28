import { reserveInvite, showInvite } from './browser-session.mjs';

const panel = document.querySelector('[data-gnomes-invite]');
if (panel) {
  const target = panel.querySelector('[data-invite]');
  async function update() {
    try {
      const invite = await reserveInvite('gnomes');
      showInvite(target,invite.joinUrl,'Game of Gnomes');
      setTimeout(update,Math.max(1000,invite.expiresAt-Date.now()-30000));
    } catch {
      target.textContent = 'Invite unavailable. Refresh to try again.';
    }
  }
  update();
}
