# CodeScale demo pack

This folder is `demo/` in the CodeScale AI repository. Open it in the test window and try every tool on real files.

Seven small folders, one per tool, in the order you can show them (about 10 minutes).
Every file here was checked against the CodeScale engine in your project.
Times on your PC will be different. The pattern (which is faster) stays the same.

## Before you start (once)
1. Open the `codescale-ai` project and press **Ctrl+F5**.
2. In the new `[Extension Development Host]` window: **File -> Open Folder** -> pick the `demo` folder.
3. **Ctrl+Shift+P** -> `CodeScale AI: Set Groq API Key` (needed for Error Solver and AI Engineering Studio).
4. **Ctrl+Shift+P** -> `CodeScale AI: Open Chat`.
5. For Run Tests only: in a terminal run `py -m pip install pytest`.

How a tool works: click its tile, then double-click the file or folder in the chat list so `Target:` shows it.
The Prove it tools ask a few questions at the top of the window and show results in the CodeScale AI output panel.

---

## 1. Error Solver  (folder `1_error_solver`)
- Run `python buggy_report.py` in a terminal. It crashes with `KeyError: 'amount'`.
- Open **Error Solver**. Paste the text from `error_log.txt`. Add `buggy_report.py`.
- Say: "I paste the error and my file. It finds the cause and gives a fix I can apply."
- Cause: the `east` sale has no `"amount"`. After you fix that, a second bug shows up: the `west` region has no sales, so the code divides by zero. Good to show a second round.

## 2. Clean Data  (folder `2_clean_data`)
- Open **Clean Data**, pick `messy_customers.csv`, look at the preview first.
- The file has 34 rows with: 1 exact duplicate, 1 empty row, extra spaces, missing phone, age and amount, mixed city spelling and date styles.
- Engine result for the basic clean: **34 rows in, 32 out**, 1 duplicate and 1 empty row removed, 2 cells trimmed. It reports 1 missing phone, 1 missing age, 1 missing amount.
- Say: "It shows a preview before it changes anything, and my original file stays safe."

## 3. Code Movie  (folder `3_code_movie`)
- Open **Code Movie**, pick `bubble_sort_demo.py`, function `bubble_sort`. Sample list: `[4, 9, 2, 7, 5]`.
- Say: "It plays the code like a movie, line by line, with the variables changing."

## 4. Run Tests  (folder `4_run_tests`)
- Open **Run Tests**, target the `4_run_tests` folder (or `test_inventory.py`).
- Expected: **7 pass, 1 fails on purpose**: `test_apply_discount_ten_percent`.
- The bug is in `inventory.py`: `apply_discount` divides by 10 instead of 100.
- Nice finish: send the failing test to **Error Solver** or **Chat with CodeScale** and ask for the fix.

## 5. Find Worst-Case Input  (folder `5_worst_case_input`)
- Open **Find Worst-Case Input**, pick `quick_sort_demo.py`, function `quick_sort_first_pivot`, size 2000.
- Engine result: slowest was reverse-sorted at about **1.5 s**. Sorted took about 0.96 s. Random took only about **0.02 s**. That is roughly 70 times faster.
- Say: "The same code is fast on random data and slow on sorted data. The tool finds the input that hurts."
- The tool says "worst observed" on purpose: it is a measured result, not a proof.

## 6. Find Crossover  (folder `6_find_crossover`)
- Open **Find Crossover**. First file `dedupe_slow.py`, second file `dedupe_fast.py`, function `dedupe`.
- Engine result: the simple version wins on small lists. The crossover is **between 100 and 500 items**. At 6,000 items: about 0.074 s versus 0.004 s (about 17 times faster).
- Say: "The 'better' algorithm is not always faster. This shows the size where it starts to win."

## 7. AI Engineering Studio + college notes  (folder `7_ai_engineering_studio`)
File to send: **`CS201_class_notes.pdf`** (4 pages of data structures notes with real text, so it can be read).
1. Open **AI Engineering Studio** (in the Build section) -> **New AI app**.
2. Name: `College notes helper`. Description: `Read my college notes and answer students' questions.`
3. Template: **Document Q&A**. Click **Create app**.
4. Open the **Knowledge** tab -> **Add files** -> pick `CS201_class_notes.pdf` -> **Build index**.
   Expected: 1 file read, no skipped files.
5. Open the **Try** tab and ask the questions in `questions_to_ask.txt`.
6. Questions 8 and 9 are NOT in the notes. The app should say so instead of making something up.
7. Optional: **Test** tab -> add the questions -> **Run all tests**. **Backend** or **Export** can make the app folder.

Checked with the Studio's own PDF reader: it reads the PDF into 9 pieces and finds the right piece for questions 1 to 7.
For questions 8 and 9 it finds nothing, so the app should refuse.

---

## Suggested running order and time
Error Solver (2 min) -> Clean Data (1) -> Code Movie (1) -> Run Tests (1.5) -> Worst-Case Input (1.5) -> Find Crossover (1.5) -> AI Engineering Studio (2).

## If something does not work
- No answer or a key message: set the Groq key again.
- Run Tests shows "No module named pytest": run `py -m pip install pytest`.
- A tool says nothing is selected: double-click the file or folder so `Target:` changes.
- Not tested here: the Error Solver, Clean Data (the AI part) and AI Studio answers need your Groq key and internet. Their wording will change each time.
