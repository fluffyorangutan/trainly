// Release stamp. VERSION at the repo root is the one source: the Worker reads it
// at build time and answers /api/version with its one line. Every page shows it
// as the last footer line. Opened from disk, the line stays empty.
fetch('/api/version')
  .then((r) => (r.ok ? r.text() : ''))
  .catch(() => '')
  .then((line) => {
    for (const el of document.querySelectorAll('[data-release]')) el.textContent = line.trim();
  });
