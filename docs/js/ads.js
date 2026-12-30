// Every ad goes through this one function, so switching to a real ad network
// means changing only this file. Resolves true if the reward was earned.
export function rewardedAd(reward) {
  return new Promise((done) => {
    const d = document.createElement('dialog');
    d.className = 'ad';
    d.innerHTML = `<p class="small">Ad placeholder. No real ad is loaded.</p><h2>Your reward: ${reward}</h2>
      <p id="ad-count" role="status">5 seconds left</p><button class="btn quiet" value="no">Skip, no reward</button>`;
    document.body.append(d);
    let left = 5;
    const end = (ok) => { clearInterval(t); d.close(); d.remove(); done(ok); };
    const t = setInterval(() => {
      left--;
      d.querySelector('#ad-count').textContent = `${left} seconds left`;
      if (left <= 0) end(true);
    }, 1000);
    d.querySelector('button').onclick = () => end(false);
    d.addEventListener('cancel', (e) => { e.preventDefault(); end(false); });
    d.showModal();
  });
}
