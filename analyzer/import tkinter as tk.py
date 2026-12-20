import tkinter as tk
from tkinter import ttk

class CuteCalculator(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("💖 Cute Calculator 💖")
        self.resizable(False, False)
        self.configure(bg="#ffe6f2")

        style = ttk.Style(self)
        style.theme_use('clam')

        # Define colors
        self.bg_color = "#ffe6f2"
        self.display_bg = "#ffffff"
        self.button_bg = "#ffb3c6"
        self.button_fg = "#4a001f"
        self.op_bg = "#ff80ab"
        self.op_fg = "#4a001f"

        # Display
        self.expr = tk.StringVar()
        display = tk.Entry(self, textvariable=self.expr, font=("Helvetica", 24), justify="right",
                           bg=self.display_bg, relief="flat", bd=5, highlightthickness=1,
                           highlightbackground="#ff80ab", highlightcolor="#ff80ab")
        display.grid(row=0, column=0, columnspan=4, padx=10, pady=10, sticky="we")

        # Button layout
        buttons = [
            ("7", self._append), ("8", self._append), ("9", self._append), ("÷", self._append),
            ("4", self._append), ("5", self._append), ("6", self._append), ("×", self._append),
            ("1", self._append), ("2", self._append), ("3", self._append), ("−", self._append),
            ("0", self._append), (".", self._append), ("=", self._calculate), ("+", self._append),
            ("C", self._clear)
        ]

        for idx, (text, cmd) in enumerate(buttons):
            row = (idx // 4) + 1
            col = idx % 4
            if text == "C":
                btn = tk.Button(self, text=text, command=cmd, font=("Helvetica", 18, "bold"),
                                bg="#ff6666", fg="white", activebackground="#ff4d4d",
                                relief="raised", bd=2, width=16, height=2)
                btn.grid(row=row, column=col, columnspan=4, padx=5, pady=5, sticky="we")
                continue

            bg = self.op_bg if text in "÷×−+＝=" else self.button_bg
            fg = self.op_fg if text in "÷×−+＝=" else self.button_fg

            btn = tk.Button(self, text=text, command=lambda t=text: cmd(t),
                            font=("Helvetica", 18), bg=bg, fg=fg,
                            activebackground="#ff99b3", activeforeground=fg,
                            relief="raised", bd=2, width=4, height=2)
            btn.grid(row=row, column=col, padx=5, pady=5)

    def _append(self, char):
        if char == "÷":
            char = "/"
        elif char == "×":
            char = "*"
        elif char == "−":
            char = "-"
        elif char == "+":
            char = "+"
        self.expr.set(self.expr.get() + char)

    def _clear(self):
        self.expr.set("")

    def _calculate(self, _=None):
        try:
            expression = self.expr.get().replace('÷', '/').replace('×', '*')
            result = eval(expression, {"__builtins__": {}}, {})
            self.expr.set(str(result))
        except Exception:
            self.expr.set("Error")

if __name__ == "__main__":
    app = CuteCalculator()
    app.mainloop()