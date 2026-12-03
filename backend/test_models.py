import os

from groq import Groq
from dotenv import load_dotenv

load_dotenv()

GROQ_API_KEY = os.getenv("GROQ_API_KEY")

client = Groq(api_key=GROQ_API_KEY)

try:
    models = client.models.list()
    print("\n--- AVAILABLE MODELS FOR YOUR KEY ---")
    for m in models.data:
        print(m.id)
    print("--------------------------------------\n")
except Exception as e:
    print("Error:", e)