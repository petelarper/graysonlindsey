// Photo editor: reads and writes content/photos.json through the GitHub API.
const REPO = 'petelarper/portfolio';
const BRANCH = 'main';
const FILE = 'content/photos.json';
const MAX_SIZE = 2200;

const $ = (selector) => document.querySelector(selector);
let token = localStorage.getItem('github-token');
let photos = [];
let loadedSha = '';
let dirty = false;
let busy = false;

const say = (text) => { $('#status').textContent = text; };

async function api(path, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method: options.body ? options.method || 'POST' : 'GET',
    body: options.body && JSON.stringify(options.body),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (!response.ok) {
    const error = new Error((await response.json().catch(() => ({}))).message || response.statusText);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function setState() {
  $('#save').disabled = busy || !dirty;
  $('#add').disabled = busy;
  $('#list').inert = busy;
}

function changed() {
  dirty = true;
  say('Unsaved changes.');
  setState();
}

function preview(photo) {
  if (photo.url) return photo.url;
  return `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${photo.image.replace(/^\/+/, '')}`;
}

function button(label, text, disabled, action) {
  const element = Object.assign(document.createElement('button'), { type: 'button', textContent: text, disabled });
  element.setAttribute('aria-label', label);
  element.addEventListener('click', action);
  return element;
}

function move(from, to) {
  photos.splice(to, 0, ...photos.splice(from, 1));
  render();
  changed();
}

function render() {
  $('#list').replaceChildren(...photos.map((photo, i) => {
    const image = Object.assign(document.createElement('img'), { src: preview(photo), alt: '', loading: 'lazy' });
    const input = Object.assign(document.createElement('input'), { value: photo.alt || '', placeholder: 'Describe the photo' });
    input.setAttribute('aria-label', 'Description');
    input.addEventListener('input', () => { photo.alt = input.value; changed(); });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      button('Move to top', '⤒', i === 0, () => move(i, 0)),
      button('Move up', '↑', i === 0, () => move(i, i - 1)),
      button('Move down', '↓', i === photos.length - 1, () => move(i, i + 1)),
      button('Remove', '×', false, () => { photos.splice(i, 1); render(); changed(); }),
    );
    const item = document.createElement('li');
    item.append(image, input, actions);
    return item;
  }));
  setState();
}

async function load() {
  say('Loading…');
  const file = await api(`/contents/${FILE}?ref=${BRANCH}`);
  const bytes = Uint8Array.from(atob(file.content.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  photos = JSON.parse(new TextDecoder().decode(bytes)).photos || [];
  loadedSha = file.sha;
  dirty = false;
  render();
  say('');
}

// Shrink to a web-sized JPEG. This also drops camera metadata such as location.
async function resize(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIZE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

const base64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result.split(',')[1]);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

async function add(files) {
  busy = true;
  setState();
  const added = [];
  const failed = [];
  for (const file of files) {
    say(`Preparing ${file.name}…`);
    try {
      const blob = await resize(file);
      const stem = file.name.replace(/\.[^.]*$/, '').replace(/[^a-z0-9_-]+/gi, '-') || 'photo';
      const name = `${stem}-${Date.now().toString(36)}${added.length}.jpg`;
      added.push({ image: `/images/web/${name}`, alt: '', blob, url: URL.createObjectURL(blob) });
    } catch {
      failed.push(file.name);
    }
  }
  photos.unshift(...added);
  busy = false;
  render();
  if (added.length) changed();
  if (failed.length) say(`Could not read ${failed.join(', ')}. Try a JPEG, or use Safari for HEIC.`);
}

// Photos and list go up together as one commit.
async function save() {
  busy = true;
  setState();
  say('Saving…');
  try {
    const head = (await api(`/git/ref/heads/${BRANCH}`)).object.sha;
    const current = await api(`/contents/${FILE}?ref=${head}`);
    if (current.sha !== loadedSha) {
      throw new Error('The photo list changed somewhere else. Reload the page, then make your changes again.');
    }
    const tree = [];
    for (const photo of photos.filter((p) => p.blob)) {
      const { sha } = await api('/git/blobs', { body: { content: await base64(photo.blob), encoding: 'base64' } });
      tree.push({ path: photo.image.slice(1), mode: '100644', type: 'blob', sha });
    }
    const list = photos.map(({ image, alt }) => ({ image, alt }));
    const json = `${JSON.stringify({ photos: list }, null, 2)}\n`;
    const { sha: listSha } = await api('/git/blobs', { body: { content: json, encoding: 'utf-8' } });
    tree.push({ path: FILE, mode: '100644', type: 'blob', sha: listSha });
    const base = (await api(`/git/commits/${head}`)).tree.sha;
    const newTree = await api('/git/trees', { body: { base_tree: base, tree } });
    const commit = await api('/git/commits', { body: { message: 'Update photos', tree: newTree.sha, parents: [head] } });
    await api(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: commit.sha } });
    loadedSha = listSha;
    photos.forEach((photo) => delete photo.blob);
    dirty = false;
    say('Saved. The site updates within a few minutes.');
  } catch (error) {
    say(`Not saved: ${error.message}`);
  }
  busy = false;
  setState();
}

async function start() {
  $('#sign-in').hidden = Boolean(token);
  $('#editor').hidden = true;
  $('#sign-out').hidden = !token;
  if (!token) return;
  try {
    await load();
    $('#editor').hidden = false;
  } catch (error) {
    if (error.status === 401) {
      signOut();
      say('That token did not work. It may have expired.');
    } else {
      say(`Could not load: ${error.message}`);
    }
  }
}

function signOut() {
  localStorage.removeItem('github-token');
  token = null;
  dirty = false;
  say('');
  start();
}

$('#sign-in').addEventListener('submit', (event) => {
  event.preventDefault();
  token = $('#token').value.trim();
  $('#token').value = '';
  localStorage.setItem('github-token', token);
  start();
});
$('#sign-out').addEventListener('click', signOut);
$('#add').addEventListener('change', (event) => {
  add([...event.target.files]).then(() => { event.target.value = ''; });
});
$('#save').addEventListener('click', save);
addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });

start();
