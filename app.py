import os
import io
import sys
import base64
import hashlib
from PIL import Image
from docx import Document
from openai import AzureOpenAI
from dotenv import load_dotenv
from flask import Flask, request, jsonify, render_template, send_from_directory, send_file

load_dotenv()

client = AzureOpenAI(
    api_key=os.getenv("AZURE_OPENAI_API_KEY"),
    api_version=os.getenv("AZURE_OPENAI_API_VERSION"),
    azure_endpoint=os.getenv("AZURE_OPENAI_ENDPOINT")
)

DEPLOYMENT_NAME = os.getenv("AZURE_OPENAI_DEPLOYMENT")

INPUT_IMAGE = "uploads/notes.jpg"
OUTPUT_MD = "outputs/notes.md"
OUTPUT_DOCX = "outputs/notes.docx"

CACHE_STORE = {}

app = Flask(__name__, static_folder="static", template_folder="templates")


def calculate_bytes_hash(file_bytes):
    """Calculates SHA-256 hash of image file bytes."""
    hasher = hashlib.sha256()
    hasher.update(file_bytes)
    return hasher.hexdigest()


def process_image(file_bytes, max_dim=1600, quality=85):
    """
    Resizes image if its dimensions exceed max_dim, keeping aspect ratio,
    and returns (base64_encoded_str, compressed_bytes).
    """
    img = Image.open(io.BytesIO(file_bytes))
    
    # Convert to RGB if needed (e.g. if PNG with transparency)
    if img.mode != 'RGB':
        img = img.convert('RGB')
        
    width, height = img.size
    if max(width, height) > max_dim:
        if width > height:
            new_width = max_dim
            new_height = int(height * (max_dim / width))
        else:
            new_height = max_dim
            new_width = int(width * (max_dim / height))
        img = img.resize((new_width, new_height), Image.Resampling.LANCZOS)
        print(f"Resized image from {width}x{height} to {new_width}x{new_height} for token efficiency.")
    else:
        print(f"Image dimensions ({width}x{height}) are within limits. No resizing needed.")
        
    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=quality)
    compressed_bytes = buffer.getvalue()
    base64_str = base64.b64encode(compressed_bytes).decode("utf-8")
    return base64_str, compressed_bytes


def process_notes(image_base64):
    """Calls Azure OpenAI to OCR and format handwritten notes."""
    print("Calling Azure OpenAI API...")
    response = client.chat.completions.create(
        model=DEPLOYMENT_NAME,
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": """
Read these handwritten notes and convert them into clean study notes.

Requirements:
- Correct spelling mistakes caused by handwriting.
- Create headings.
- Create bullet points.
- Preserve all important information.
- Return Markdown only.
"""
                    },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:image/jpeg;base64,{image_base64}",
                            "detail": "high"
                        }
                    }
                ]
            }
        ],
        max_completion_tokens=2000  # Prevent runaway output token usage
    )

    # Log token usage details
    usage = response.usage
    tokens_used = usage.total_tokens if usage else None
    if usage:
        print(f"Token Usage - Prompt: {usage.prompt_tokens}, Completion: {usage.completion_tokens}, Total: {usage.total_tokens}")

    return response.choices[0].message.content, tokens_used


def save_markdown(content, filepath):
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(content)


def save_docx(content, filepath):
    doc = Document()
    for line in content.splitlines():
        doc.add_paragraph(line)
    doc.save(filepath)


# --- Flask Web Server Routes ---

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/outputs/<path:filename>")
def serve_output(filename):
    # Backward compatibility for static files
    return send_from_directory("outputs", filename)


@app.route("/api/upload", methods=["POST"])
def upload_file():
    if "image" not in request.files:
        return jsonify({"error": "No image file provided"}), 400
        
    file = request.files["image"]
    if file.filename == "":
        return jsonify({"error": "No selected file"}), 400
        
    try:
        file_bytes = file.read()
        img_hash = calculate_bytes_hash(file_bytes)
        
        # Check in-memory cache
        if img_hash in CACHE_STORE:
            print("Reusing in-memory cached outputs for hash:", img_hash)
            cached_data = CACHE_STORE[img_hash]
            return jsonify({
                "hash": img_hash,
                "content": cached_data["content"],
                "cached": True,
                "tokens_used": cached_data["tokens_used"]
            })
            
        # Process and compress image in memory
        image_base64, _ = process_image(file_bytes)
            
        # Call Azure OpenAI API
        content, tokens_used = process_notes(image_base64)
        
        # Save to in-memory cache
        CACHE_STORE[img_hash] = {
            "content": content,
            "tokens_used": tokens_used
        }
        
        return jsonify({
            "hash": img_hash,
            "content": content,
            "cached": False,
            "tokens_used": tokens_used
        })
        
    except Exception as e:
        print("Error during processing:", str(e))
        return jsonify({"error": str(e)}), 500


@app.route("/api/download/docx", methods=["POST"])
def download_docx_in_memory():
    data = request.json
    if not data or "content" not in data:
        return jsonify({"error": "Invalid request payload"}), 400
        
    content = data["content"]
    
    try:
        doc = Document()
        for line in content.splitlines():
            doc.add_paragraph(line)
            
        bio = io.BytesIO()
        doc.save(bio)
        bio.seek(0)
        
        return send_file(
            bio,
            as_attachment=True,
            download_name="study_notes.docx",
            mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
    except Exception as e:
        print("Error exporting DOCX:", str(e))
        return jsonify({"error": str(e)}), 500


# --- Main Runner ---

def main():
    os.makedirs("uploads", exist_ok=True)
    os.makedirs("outputs", exist_ok=True)

    # CLI mode check
    if "--cli" in sys.argv:
        print("Running in CLI mode...")
        if not os.path.exists(INPUT_IMAGE):
            print(f"Error: Input image not found at {INPUT_IMAGE}")
            print("Please place a handwritten notes image at uploads/notes.jpg and run again.")
            return

        with open(INPUT_IMAGE, "rb") as f:
            file_bytes = f.read()
        current_hash = calculate_bytes_hash(file_bytes)
        
        md_path = f"outputs/{current_hash}.md"
        docx_path = f"outputs/{current_hash}.docx"
        jpg_path = f"outputs/{current_hash}.jpg"

        if os.path.exists(md_path) and os.path.exists(docx_path) and os.path.exists(jpg_path):
            print("No changes detected in input image. Reusing cached outputs.")
            return

        # Resize, compress, and encode
        image_base64, compressed_bytes = process_image(file_bytes)
        with open(jpg_path, "wb") as f:
            f.write(compressed_bytes)

        # Process and save
        notes, _ = process_notes(image_base64)
        save_markdown(notes, md_path)
        save_docx(notes, docx_path)
        
        # Save backwards compatible defaults
        save_markdown(notes, OUTPUT_MD)
        save_docx(notes, OUTPUT_DOCX)

        print("Done!")
        print("Saved Markdown and DOCX files.")
    else:
        print("Starting web server at http://127.0.0.1:5000")
        app.run(host="127.0.0.1", port=5000, debug=True)


if __name__ == "__main__":
    main()
