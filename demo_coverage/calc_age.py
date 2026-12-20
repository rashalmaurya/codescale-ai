def calculate_age(age):
    if age < 0 or age > 120:
        raise ValueError("Invalid age")
    elif age >= 18:
        return "Adult"
    else:
        return "Minor"