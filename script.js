// Короткая запись для поиска элемента на странице
const $ = (selector) => document.querySelector(selector);

let host = ''; // IP-адрес робота
let ws = null; // соединение для видео
let reconnectTimer = null; // таймер повторного подключения
let lastFrame = null; // последний кадр с камеры

// Сохранение настроек в браузере, чтобы не вводить их заново
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch {} }
};

// Показывает сообщение пользователю
function showMessage(text) {
  $('#message').textContent = text;
}

// -------------------
// -- ЗАПРОСЫ --
// -------------------

// Отправляет запрос роботу и возвращает ответ
async function api(path, options = {}, timeout = 3000) {
  // проверяем, указан ли адрес
  if (!host) throw new Error('Сначала укажите IP робота');
  const controller = new AbortController();
  // если робот долго молчит, отменяем запрос
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(`http://${host}${path}`, { ...options, signal: controller.signal });
    // если робот вернул ошибку, сообщаем о ней
    if (!response.ok) throw new Error(await response.text() || `Ошибка ${response.status}`);
    const type = response.headers.get('Content-Type') || '';
    return { type, data: await response.arrayBuffer() };
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError) {
      throw new Error('Робот не отвечает');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// Превращает ответ робота в текст
const toText = (result) => new TextDecoder().decode(result.data);
// Короткая запись для POST-запроса
const post = (path) => api(path, { method: 'POST' });

// -------------------
// -- ПОДКЛЮЧЕНИЕ --
// -------------------

// Меняет надпись и цвет индикатора
function setOnline(online) {
  $('#status').textContent = online ? 'Подключено' : 'Не подключено';
  $('#status').classList.toggle('online', online);
}

// Проверяет, отвечает ли робот
async function checkStatus() {
  const checked = host;
  if (!checked) return;
  let online = true;
  try { await api('/status'); } catch { online = false; }
  if (checked === host) setOnline(online); // адрес мог смениться, пока ждали
}

// Подключение к роботу по введённому адресу
function connect(address) {
  // убираем лишнее из адреса
  host = address.trim().replace(/^\w+:\/\//, '').replace(/\/+$/, '');
  $('#ip').value = host;
  store.set('robotIp', host);
  setOnline(false);
  $('#powerBtn').textContent = 'Энергосбережение: ?';
  powerSave = null;
  checkStatus();
  openStream();
}

// -------------------
// -- ВИДЕО --
// -------------------

// Прячет видео, когда нет соединения
function hideVideo() {
  $('#video').hidden = true;
  $('#noVideo').hidden = false;
  lastFrame = null;
}

// Открывает видеотрансляцию
function openStream() {
  clearTimeout(reconnectTimer);
  // закрываем старое соединение
  if (ws) {
    ws.onclose = ws.onmessage = null;
    ws.close();
  }
  hideVideo();
  if (!host) return;

  try { ws = new WebSocket(`ws://${host}/stream`); }
  catch { showMessage('Неверный адрес'); return; }

  ws.binaryType = 'blob';
  // пришёл новый кадр, показываем его
  ws.onmessage = (event) => {
    lastFrame = new Blob([event.data], { type: 'image/jpeg' });
    const img = $('#video');
    URL.revokeObjectURL(img.src); // удаляем прошлый кадр из памяти
    img.src = URL.createObjectURL(lastFrame);
    img.hidden = false;
    $('#noVideo').hidden = true;
  };
  // если связь пропала, пробуем снова через 3 секунды
  ws.onclose = () => {
    hideVideo();
    reconnectTimer = setTimeout(openStream, 3000);
  };
}

// -------------------
// -- ПЕРЕДВИЖЕНИЕ --
// -------------------

const held = []; // нажатые кнопки, главная та, что нажата последней
let pendingMove = null; // команда, на которую ещё нет ответа

// Отправляет команду движения
async function sendMove() {
  const direction = held[held.length - 1];
  // нечего отправлять или прошлая команда ещё в пути
  if (!direction || pendingMove) return;
  pendingMove = post(`/${direction}?speed=${$('#speed').value}`)
    .then(() => showMessage(''))
    .catch((error) => showMessage(error.message));
  await pendingMove;
  pendingMove = null;
}

// Отправляет команду остановки
function sendStop() {
  const stop = () => post('/stop').catch((error) => showMessage(error.message));
  stop();
  // повторяем стоп, чтобы старая команда его не перебила
  if (pendingMove) pendingMove.then(stop);
}

// Подсвечивает нажатую кнопку
function highlight() {
  document.querySelectorAll('[data-dir]').forEach((button) => {
    button.classList.toggle('active', button.dataset.dir === held[held.length - 1]);
  });
}

// Нажали кнопку движения
function press(direction) {
  if (held.includes(direction)) return;
  held.push(direction);
  highlight();
  sendMove();
}

// Отпустили кнопку движения
function release(direction) {
  const index = held.indexOf(direction);
  if (index === -1) return;
  held.splice(index, 1);
  highlight();
  // если другая кнопка ещё нажата, едем по ней, иначе стоп
  held.length ? sendMove() : sendStop();
}

// Полная остановка
function stopAll() {
  held.length = 0;
  highlight();
  sendStop();
}

// пока кнопка нажата, повторяем команду
setInterval(sendMove, 250);

// управление кнопками мышью или пальцем
document.querySelectorAll('[data-dir]').forEach((button) => {
  const direction = button.dataset.dir;
  button.addEventListener('pointerdown', (event) => {
    if (event.button === 0) press(direction);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((name) => {
    button.addEventListener(name, () => release(direction));
  });
  button.addEventListener('contextmenu', (event) => event.preventDefault());
});

$('#stopBtn').addEventListener('click', stopAll);
// если ушли из окна, останавливаем робота
window.addEventListener('blur', () => { if (held.length) stopAll(); });

// -------------------
// -- КЛАВИАТУРА --
// -------------------

// Какая клавиша за что отвечает (работает и на русской раскладке)
const keys = { KeyW: 'forward', KeyA: 'left', KeyS: 'backward', KeyD: 'right' };

// Нажатие клавиши
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // не управляем, когда открыто окно или вводится текст
  if ($('dialog[open]') || event.target.matches('input:not([type=range]), textarea')) return;

  if (keys[event.code]) {
    event.preventDefault();
    if (!event.repeat) press(keys[event.code]);
  } else if (event.code === 'Space') {
    event.preventDefault();
    stopAll();
  } else if (event.code === 'KeyP' && !event.repeat) {
    takePhoto();
  }
});

// Отпускание клавиши
document.addEventListener('keyup', (event) => {
  if (keys[event.code]) release(keys[event.code]);
});

// показываем выбранную скорость
$('#speed').addEventListener('input', (event) => {
  $('#speedValue').textContent = event.target.value;
});

// -------------------
// -- КАМЕРА --
// -------------------

// Скачивает файл на компьютер
function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Делает фото и сохраняет его
async function takePhoto() {
  const name = `robot_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.jpg`; // в названии дата и время
  try {
    const result = await api('/photo', {}, 8000);
    download(new Blob([result.data], { type: 'image/jpeg' }), name);
    showMessage('Фото сохранено');
  // если не вышло, берём кадр из видео
  } catch (error) {
    if (lastFrame) {
      download(lastFrame, name);
      showMessage('Сохранён кадр из трансляции');
    } else {
      showMessage(error.message);
    }
  }
}

$('#photoBtn').addEventListener('click', takePhoto);

// -------------------
// -- ЭНЕРГОСБЕРЕЖЕНИЕ --
// -------------------

let powerSave = null; // пока не знаем, включено или нет

// Включает и выключает энергосбережение
$('#powerBtn').addEventListener('click', async () => {
  const next = powerSave !== true;
  try {
    await post(`/powersave?state=${next ? 1 : 0}`);
    powerSave = next;
    $('#powerBtn').textContent = `Энергосбережение: ${next ? 'вкл' : 'выкл'}`;
  } catch (error) {
    showMessage(error.message);
  }
});

// -------------------
// -- АВТОНОМНЫЙ РЕЖИМ --
// -------------------

// Показывает, когда робот выйдет из автономного режима
function showAutoInfo() {
  const end = Number(store.get('autoEnd')) || showAutoInfo.end || 0;
  const active = end > Date.now();
  $('#autoInfo').hidden = !active;
  if (active) {
    const time = new Date(end).toLocaleString('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
    });
    $('#autoInfo').textContent = `Автономный режим. Робот выйдет из него: ${time}`;
  }
}

// Отправка формы автономного режима
$('#autoForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const { duration, interval } = form.elements;
  form.querySelector('.error').textContent = '';
  try {
    await post(`/autonomous?duration=${duration.value}&interval=${interval.value}`);
    // считаем время окончания (минуты переводим в миллисекунды)
    showAutoInfo.end = Date.now() + duration.value * 60000;
    store.set('autoEnd', showAutoInfo.end);
    showAutoInfo();
    $('#autoDialog').close();
  } catch (error) {
    form.querySelector('.error').textContent = error.message;
  }
});

// убираем надпись, когда время вышло
setInterval(showAutoInfo, 10000);

// -------------------
// -- ФАЙЛЫ --
// -------------------

const filesError = $('#filesForm .error'); // сюда пишем ошибки
let receivedUrls = []; // ссылки на полученные фото

// Получение списка фото
$('#listBtn').addEventListener('click', async () => {
  filesError.textContent = '';
  $('#fileList').replaceChildren();
  try {
    const names = JSON.parse(toText(await api('/sd/list', {}, 15000)))
      .filter((name) => /\.jpg$/i.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!names.length) filesError.textContent = 'На карте нет фотографий .jpg';
    // для каждого фото делаем строку с галочкой
    for (const name of names) {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = name;
      label.append(box, ' ' + name);
      $('#fileList').append(label);
    }
  } catch (error) {
    filesError.textContent = error.message;
  }
});

// Робот присылает все фото одним куском, здесь режем его на файлы
function parseMultipart(buffer, contentType) {
  const boundary = contentType.match(/boundary="?([^";]+)/)?.[1]; // метка, которая разделяет файлы
  if (!boundary) throw new Error('В ответе нет boundary');

  const bytes = new Uint8Array(buffer);
  const encode = (text) => new TextEncoder().encode(text);
  // поиск нужного места в данных
  const find = (pattern, from) => {
    for (let i = bytes.indexOf(pattern[0], from); i !== -1; i = bytes.indexOf(pattern[0], i + 1)) {
      if (pattern.every((byte, j) => bytes[i + j] === byte)) return i;
    }
    return -1;
  };

  const delimiter = encode(`--${boundary}`);
  const headerEnd = encode('\r\n\r\n');
  const parts = [];
  let start = find(delimiter, 0);

  // идём от метки к метке
  while (start !== -1) {
    const next = find(delimiter, start + delimiter.length);
    if (next === -1) break;
    const split = find(headerEnd, start);
    if (split !== -1 && split < next) {
      // достаём название и тип файла
      const headers = new TextDecoder().decode(bytes.subarray(start, split));
      const name = headers.match(/(?:filename|name)="([^"]*)"/i)?.[1];
      const type = headers.match(/Content-Type:\s*([^\r\n]+)/i)?.[1] || '';
      parts.push({ name, blob: new Blob([bytes.slice(split + 4, next - 2)], { type }) });
    }
    start = next;
  }
  return parts;
}

// Показывает список полученных фото
function showReceived(parts, paths) {
  // очищаем прошлый список
  receivedUrls.forEach(URL.revokeObjectURL);
  receivedUrls = [];
  $('#received').replaceChildren(...parts.map((part, i) => {
    const name = (part.name || paths[i] || `file_${i + 1}.jpg`).split('/').pop();
    const item = document.createElement('li');
    const img = document.createElement('img');
    const url = URL.createObjectURL(part.blob);
    receivedUrls.push(url);
    img.src = url;
    img.alt = '';
    const title = document.createElement('span');
    title.textContent = name;
    const button = document.createElement('button');
    button.textContent = 'Скачать';
    button.onclick = () => download(part.blob, name);
    item.append(img, title, button);
    return item;
  }));
}

// Запрос выбранных фото
$('#filesForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  filesError.textContent = '';

  // собираем отмеченные и вписанные вручную названия
  const checked = [...document.querySelectorAll('#fileList input:checked')].map((box) => box.value);
  const typed = $('#manual').value.split('\n');
  const paths = [...new Set([...checked, ...typed]
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => name.startsWith('/') ? name : '/' + name)
    .map((path) => /\.[^./]+$/.test(path) ? path : path + '.jpg'))];

  // если ничего не выбрано, сообщаем об ошибке
  if (!paths.length) {
    filesError.textContent = 'Отметьте или впишите хотя бы один файл';
    return;
  }

  const button = event.submitter;
  button.disabled = true; // чтобы не нажали дважды
  try {
    const result = await api('/sd/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: paths })
    }, 60000);
    const parts = parseMultipart(result.data, result.type);
    showReceived(parts, paths);
    const got = new Set(parts.map((part) => part.name));
    const missing = paths.map((path) => path.split('/').pop()).filter((name) => !got.has(name));
    if (missing.length) filesError.textContent = `Не получены: ${missing.join(', ')}`;
  } catch (error) {
    filesError.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

// -------------------
// -- ОКНА И ЗАПУСК --
// -------------------

// Открывает окно, перед этим останавливая робота
function openDialog(id) {
  if (held.length) stopAll();
  $(id).showModal();
}

$('#autoOpen').addEventListener('click', () => openDialog('#autoDialog'));
$('#filesOpen').addEventListener('click', () => openDialog('#filesDialog'));
document.querySelectorAll('[data-close]').forEach((button) => {
  button.addEventListener('click', () => button.closest('dialog').close());
});

// Кнопка «Подключить»
$('#ipForm').addEventListener('submit', (event) => {
  event.preventDefault();
  connect($('#ip').value);
  document.activeElement.blur(); // убираем курсор из поля, чтобы работал WASD
});

// проверяем связь каждые 3 секунды
setInterval(checkStatus, 3000);
showAutoInfo();
// если адрес уже сохранён, подключаемся сразу
if (store.get('robotIp')) connect(store.get('robotIp'));
