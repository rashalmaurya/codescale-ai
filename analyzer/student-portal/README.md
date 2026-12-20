# Student Portal (HTML + CSS + JavaScript)

A responsive, award‑level web app for students that includes:

- **Sticky left sidebar** with navigation (hamburger menu on mobile)
- **12‑column CSS Grid** layout (collapses to a single column on small screens)
- **Weekly Timetable**
- **To‑Do List**
- **Attendance Sheet**
- **Grade Calculator**
- **Quick Notes**

## Getting Started

1. **Clone / copy** the `student-portal` folder to your machine.  
2. Open the folder in **VS Code** (or any editor).  
3. Install the **Live Server** extension (or use any static‑file server).  
4. Right‑click `index.html` → **Open with Live Server**.  
5. All data (tasks, timetable, attendance, notes) are stored in **localStorage**,
   so they persist between sessions on the same browser.

## File Overview

- `index.html` – page skeleton, navigation, and all sections.  
- `css/style.css` – global styles, responsive 12‑column grid, sticky sidebar,
  glass‑morphism cards, animations, and the award‑level design system.  
- `js/main.js` – UI logic, localStorage helpers, component interactions, and
  the mobile hamburger toggle.  

## Customising the Design

The design tokens are defined in `css/style.css` under `:root`:
