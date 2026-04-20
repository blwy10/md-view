async function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
}

(async () => {
  const theme = await window.mdView.getTheme();
  applyTheme(theme);
})();

window.mdView.onThemeChanged((theme) => {
  applyTheme(theme);
});

window.mdView.onLoadMarkdown((html) => {
  const contentEl = document.getElementById('content');
  const welcomeEl = document.getElementById('welcome');

  welcomeEl.style.display = 'none';
  contentEl.innerHTML = html;

  window.scrollTo(0, 0);
  clearFind();
});

window.mdView.onUpdateMarkdown((html) => {
  const contentEl = document.getElementById('content');
  contentEl.innerHTML = html;
  clearFind();
});

// --- Find bar ---

const findBar = document.getElementById('find-bar');
const findInput = document.getElementById('find-input');
const findMatches = document.getElementById('find-matches');
const findPrevBtn = document.getElementById('find-prev');
const findNextBtn = document.getElementById('find-next');
const findCloseBtn = document.getElementById('find-close');

let matches = [];
let currentIndex = -1;

function searchContent(text) {
  matches = [];
  currentIndex = -1;
  if (!text) return;

  const contentEl = document.getElementById('content');
  const searchLower = text.toLowerCase();
  const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);

  let node;
  while ((node = walker.nextNode())) {
    const nodeLower = node.textContent.toLowerCase();
    let idx = 0;
    while ((idx = nodeLower.indexOf(searchLower, idx)) !== -1) {
      matches.push({ node, offset: idx, length: text.length });
      idx += text.length;
    }
  }
}

function highlightMatches() {
  CSS.highlights.delete('find-match');
  CSS.highlights.delete('find-match-active');
  if (matches.length === 0) return;

  const ranges = matches.map(({ node, offset, length }) => {
    const r = new Range();
    r.setStart(node, offset);
    r.setEnd(node, offset + length);
    return r;
  });
  CSS.highlights.set('find-match', new Highlight(...ranges));

  if (currentIndex >= 0 && currentIndex < matches.length) {
    const { node, offset, length } = matches[currentIndex];
    const r = new Range();
    r.setStart(node, offset);
    r.setEnd(node, offset + length);
    CSS.highlights.set('find-match-active', new Highlight(r));
  }
}

function scrollToMatch() {
  if (currentIndex < 0 || currentIndex >= matches.length) return;
  const { node, offset, length } = matches[currentIndex];
  const r = new Range();
  r.setStart(node, offset);
  r.setEnd(node, offset + length);
  const rect = r.getBoundingClientRect();
  const pad = findBar.offsetHeight + 20;
  if (rect.top < pad || rect.bottom > window.innerHeight) {
    window.scrollTo({ top: window.scrollY + rect.top - pad - 40, behavior: 'smooth' });
  }
}

function updateMatchDisplay() {
  if (matches.length > 0) {
    findMatches.textContent = `${currentIndex + 1} of ${matches.length}`;
  } else {
    findMatches.textContent = findInput.value ? 'No results' : '';
  }
}

function clearFind() {
  matches = [];
  currentIndex = -1;
  CSS.highlights.delete('find-match');
  CSS.highlights.delete('find-match-active');
  if (!findBar.classList.contains('hidden') && findInput.value) {
    searchContent(findInput.value);
    if (matches.length > 0) currentIndex = 0;
    highlightMatches();
    updateMatchDisplay();
  }
}

function showFindBar() {
  findBar.classList.remove('hidden');
  findInput.focus();
  findInput.select();
}

function hideFindBar() {
  findBar.classList.add('hidden');
  findMatches.textContent = '';
  findInput.value = '';
  matches = [];
  currentIndex = -1;
  CSS.highlights.delete('find-match');
  CSS.highlights.delete('find-match-active');
}

function doFind(forward) {
  if (!findInput.value || matches.length === 0) return;
  if (forward) {
    currentIndex = (currentIndex + 1) % matches.length;
  } else {
    currentIndex = (currentIndex - 1 + matches.length) % matches.length;
  }
  highlightMatches();
  scrollToMatch();
  updateMatchDisplay();
}

window.mdView.onToggleFindBar(() => {
  if (findBar.classList.contains('hidden')) {
    showFindBar();
  } else {
    hideFindBar();
  }
});

findInput.addEventListener('input', () => {
  const text = findInput.value;
  if (text) {
    searchContent(text);
    if (matches.length > 0) currentIndex = 0;
    highlightMatches();
    scrollToMatch();
  } else {
    matches = [];
    currentIndex = -1;
    CSS.highlights.delete('find-match');
    CSS.highlights.delete('find-match-active');
  }
  updateMatchDisplay();
});

findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    doFind(!e.shiftKey);
  } else if (e.key === 'Escape') {
    hideFindBar();
  }
});

findNextBtn.addEventListener('click', () => {
  doFind(true);
  findInput.focus();
});
findPrevBtn.addEventListener('click', () => {
  doFind(false);
  findInput.focus();
});
findCloseBtn.addEventListener('click', () => hideFindBar());
