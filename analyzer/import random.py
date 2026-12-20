import random

def print_instructions():
    print("Welcome to the Number Guessing Game!")
    print("I'm thinking of a number between 1 and 100.")
    print("Try to guess the number. After each guess, I'll tell you if")
    print("your guess is too low, too high, or correct.")
    print("You can type 'quit' at any time to exit the game.\n")

def play_game():
    number_to_guess = random.randint(1, 100)
    attempts = 0

    while True:
        guess = input("Enter your guess (or 'quit' to exit): ").strip()
        if guess.lower() == 'quit':
            print("Thanks for playing! Goodbye.")
            break

        if not guess.isdigit():
            print("Please enter a valid number.")
            continue

        guess = int(guess)
        attempts += 1

        if guess < number_to_guess:
            print("Too low! Try again.\n")
        elif guess > number_to_guess:
            print("Too high! Try again.\n")
        else:
            print(f"Congratulations! You guessed the number {number_to_guess} in {attempts} attempts.\n")
            play_again = input("Do you want to play again? (yes/no): ").strip().lower()
            if play_again.startswith('y'):
                print("\nStarting a new game...\n")
                number_to_guess = random.randint(1, 100)
                attempts = 0
            else:
                print("Thanks for playing! Goodbye.")
                break

if __name__ == "__main__":
    print_instructions()
    play_game()