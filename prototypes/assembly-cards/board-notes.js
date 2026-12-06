const dialog = document.getElementById("board-notes");
const heading = dialog.querySelector("h2");
const form = dialog.querySelector("form");
const field = form.querySelector("textarea");
const filter = dialog.querySelector("select");
const statusLine = dialog.querySelector('[role="status"]');
const list = dialog.querySelector("ul");
const endpoint = location.port === "8000" ? `http://${location.hostname}:8003/api/notes` : "/api/notes";
const drafts = new Map();
let card = null;
let readVersion = 0;
let busy = false;

async function request(data) {
  const options = data ? {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)
  } : {cache: "no-store"};
  const response = await fetch(endpoint, options);
  if (!response.ok) throw new Error();
  return response.json();
}

function draft() {
  if (!drafts.has(card.id)) drafts.set(card.id, {id: crypto.randomUUID(), text: ""});
  return drafts.get(card.id);
}
field.addEventListener("input", () => { draft().text = field.value; });

async function refresh(message = "") {
  const version = ++readVersion;
  statusLine.textContent = message;
  list.replaceChildren();
  try {
    const notes = await request();
    if (version !== readVersion) return;
    const rows = Object.entries(notes).reverse().filter(([, n]) =>
      card ? n.card === card.id : n.status === filter.value);
    for (const [id, note] of rows) {
      const item = document.createElement("li");
      const linksToCard = !card && Boolean(note.card);
      const title = document.createElement(linksToCard ? "a" : "strong");
      title.textContent = card ? (note.status === "open" ? "Open" : "Resolved") : note.title;
      if (linksToCard) {
        title.href = location.pathname + "#pin=" + encodeURIComponent(note.card);
        title.addEventListener("click", () => dialog.close());
      }
      const text = document.createElement("p");
      text.textContent = note.text;
      const toggle = document.createElement("button");
      const next = note.status === "open" ? "resolved" : "open";
      toggle.textContent = next === "resolved" ? "Resolve" : "Reopen";
      toggle.addEventListener("click", async () => {
        toggle.disabled = true;
        try {
          await request({action: "set-status", id, status: next});
          await refresh();
        } catch {
          statusLine.textContent = "Couldn’t update this note. Try again.";
          toggle.disabled = false;
        }
      });
      item.append(title, text, toggle);
      list.append(item);
    }
    if (!rows.length && !message) statusLine.textContent = card ? "No notes on this card yet." : "No notes with this status.";
  } catch {
    if (version === readVersion) statusLine.textContent = "Can’t read the backlog. Start the local notes server and try again.";
  }
}

function openNotes(target) {
  if (busy) return;
  card = target;
  heading.textContent = card ? card.title : "Note backlog";
  form.hidden = !card;
  dialog.querySelector("[data-filter]").hidden = !!card;
  if (card) field.value = draft().text;
  if (!dialog.open) dialog.showModal();
  (card ? field : filter).focus();
  refresh();
}
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (busy || !field.value.trim()) return;
  busy = true;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = field.disabled = true;
  try {
    await request({action: "add", id: draft().id, card: card.id, text: field.value.trim()});
    drafts.delete(card.id);
    field.value = "";
    await refresh("Saved to the backlog.");
  } catch {
    statusLine.textContent = "Couldn’t save. Your note is here to retry.";
  } finally {
    busy = false;
    submit.disabled = field.disabled = false;
  }
});
dialog.querySelector("[data-close]").onclick = () => dialog.close();
dialog.querySelector("[data-backlog]").onclick = () => openNotes(null);
filter.onchange = () => refresh();
dialog.addEventListener("keydown", event => event.stopPropagation());
document.getElementById("action-board-notes").onclick = () => openNotes(null);
document.addEventListener("assembly-note", event => openNotes(event.detail));
