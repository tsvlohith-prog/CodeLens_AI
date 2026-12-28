"""Trusted fixture programs: lists, dicts, and sensitive/object sanitization."""


def run_collections() -> None:
    items = [10, 20, 30]
    alias = items
    items.append(40)
    profile = {"name": "Ada", "count": len(alias)}
    print(profile["count"])


def run_safety_check() -> None:
    class CustomBox:
        def __init__(self, secret_inside: str) -> None:
            self.secret_inside = secret_inside

    api_key = "should-never-appear-in-trace"
    box = CustomBox("hidden")
    config = {"token": "abc-123", "theme": "dark"}
    cyclic: list[object] = []
    cyclic.append(cyclic)
    print(len(config), bool(api_key), bool(box))
