def handler(event, context):
    trigger = event.get("triggerSource", "")
    user_attrs = (event.get("request") or {}).get("userAttributes") or {}
    email = (user_attrs.get("email") or "").strip().lower()

    if trigger == "PreSignUp_SignUp" and email.endswith(".facy.invalid"):
        raise Exception("Reserved domain cannot self-register")

    return event
