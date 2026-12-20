/* --------------------------------------------------------------
   Utility: localStorage helpers
-------------------------------------------------------------- */
const storage = {
  get(key, fallback) {
    const data = localStorage.getItem(key);
    return data ? JSON.parse(data) : fallback;
  },
  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }
};

/* --------------------------------------------------------------
   Navigation – Hamburger toggle (mobile)
-------------------------------------------------------------- */
const hamburger = document.getElementById('hamburger');
const sidebar = document.getElementById('sidebar');

hamburger.addEventListener('click', () => {
  const expanded = hamburger.getAttribute('aria-expanded') === 'true';
  hamburger.setAttribute('aria-expanded', !expanded);
  sidebar.classList.toggle('open');
});

/* --------------------------------------------------------------
   Timetable – simple static example (editable via localStorage)
-------------------------------------------------------------- */
const timetableContainer = document.querySelector('.timetable-grid');

function renderTimetable() {
  const defaultSlots = [
    ['Mon', 'Math', 'Physics', 'Chemistry', 'English'],
    ['Tue', 'Biology', 'History', 'Math', 'Art'],
    ['Wed', 'Physics', 'Math', 'Computer', 'PE'],
    ['Thu', 'Chemistry', 'English', 'Biology', 'Music'],
    ['Fri', 'History', 'Art', 'Physics', 'Math']
  ];
  const data = storage.get('timetable', defaultSlots);
  let html = '<table><thead><tr><th>Day</th><th>Period 1</th><th>Period 2</th><th>Period 3</th><th>Period 4</th></tr></thead><tbody>';
  data.forEach(row => {
    html += '<tr>';
    row.forEach(cell => html += `<td>${cell}</td>`);
    html += '</tr>';
  });
  html += '</tbody></table>';
  timetableContainer.innerHTML = html;
}
renderTimetable();

/* --------------------------------------------------------------
   To‑Do List
-------------------------------------------------------------- */
const taskInput = document.getElementById('task-input');
const taskList = document.getElementById('task-list');

function loadTasks() {
  const tasks = storage.get('tasks', []);
  taskList.innerHTML = '';
  tasks.forEach((t, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${t}</span><button data-index="${i}">✖</button>`;
    taskList.appendChild(li);
  });
}
loadTasks();

taskInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && taskInput.value.trim()) {
    const tasks = storage.get('tasks', []);
    tasks.push(taskInput.value.trim());
    storage.set('tasks', tasks);
    taskInput.value = '';
    loadTasks();
  }
});
taskList.addEventListener('click', e => {
  if (e.target.tagName === 'BUTTON') {
    const idx = e.target.dataset.index;
    const tasks = storage.get('tasks', []);
    tasks.splice(idx, 1);
    storage.set('tasks', tasks);
    loadTasks();
  }
});

/* --------------------------------------------------------------
   Attendance Sheet
-------------------------------------------------------------- */
const attendanceDiv = document.getElementById('attendance-table');

function renderAttendance() {
  const defaultStudents = [
    ['Alice', '', '', '', ''],
    ['Bob', '', '', '', ''],
    ['Charlie', '', '', '', ''],
    ['Diana', '', '', '', '']
  ];
  const data = storage.get('attendance', defaultStudents);
  let html = '<table><thead><tr><th>Student</th><th>Mon</th><th>Tue</th><th>Wed</th><th>Thu</th></tr></thead><tbody>';
  data.forEach((row, rIdx) => {
    html += '<tr>';
    row.forEach((cell, cIdx) => {
      if (cIdx === 0) {
        html += `<td>${cell}</td>`;
      } else {
        const checked = cell === 'P' ? 'checked' : '';
        html += `<td><input type="checkbox" data-r="${rIdx}" data-c="${cIdx}" ${checked}></td>`;
      }
    });
    html += '</tr>';
  });
  html += '</tbody></table>';
  attendanceDiv.innerHTML = html;
}
renderAttendance();

attendanceDiv.addEventListener('change', e => {
  if (e.target.type === 'checkbox') {
    const r = e.target.dataset.r;
    const c = e.target.dataset.c;
    const data = storage.get('attendance', []);
    data[r][c] = e.target.checked ? 'P' : '';
    storage.set('attendance', data);
  }
});

/* --------------------------------------------------------------
   Grade Calculator
-------------------------------------------------------------- */
const gradeInput = document.getElementById('grade-input');
const gradeBtn   = document.getElementById('calc-grade');
const gradeOut   = document.getElementById('grade-output');

gradeBtn.addEventListener('click', () => {
  const score = parseFloat(gradeInput.value);
  if (isNaN(score) || score < 0 || score > 100) {
    gradeOut.textContent = 'Enter a valid score (0‑100).';
    gradeOut.style.color = '#e53935';
    return;
  }
  let letter;
  if (score >= 90) letter = 'A';
  else if (score >= 80) letter = 'B';
  else if (score >= 70) letter = 'C';
  else if (score >= 60) letter = 'D';
  else letter = 'F';
  gradeOut.textContent = `Score: ${score} → Grade: ${letter}`;
  gradeOut.style.color = '#2e7d32';
});

/* --------------------------------------------------------------
   Quick Notes (auto‑save)
-------------------------------------------------------------- */
const notesArea = document.getElementById('notes-area');
notesArea.value = storage.get('notes', '');

notesArea.addEventListener('input', () => {
  storage.set('notes', notesArea.value);
});