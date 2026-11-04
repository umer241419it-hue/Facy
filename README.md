# Facy - Face Recognition Attendance System

An automated, real-time facial recognition attendance system built using **Python**, **OpenCV**, and the **`face_recognition`** library (powered by `dlib`). 

The system captures live video via webcam, matches faces against known profile images, labels recognised individuals with visual feedback, and logs their attendance timestamp to a daily CSV spreadsheet.

---

## Features

- **Real-Time Detection & Recognition**: Fast live webcam feed processing with frame downscaling for optimal performance.
- **Automated CSV Logging**: Automatically creates and appends to a daily CSV file named after today's date (`YYYY-MM-DD.csv`).
- **One-Time Mark Per Session**: Prevents duplicate attendance entries during the same running session.
- **Visual Feedback**: Overlays the recognized student's name and status ("Present") on the live camera stream.
- **Easy Customization**: Simple setup to register new faces and names.

---

## Project Structure

```text
Facy/
│
├── faces/                  # Directory containing reference photos of students/individuals
│   └── .gitkeep
├── main.py                 # Core application script (video capture, recognition, logging)
├── requirements.txt        # Python package dependencies
├── .gitignore              # Files and folders excluded from version control
└── README.md               # Project documentation
```

---

## Prerequisites

- **Python**: Version `3.8` to `3.11` recommended.
- **Webcam**: Built-in or external USB camera.
- **C++ Compiler & CMake** (Windows): The underlying `dlib` library compiles C++ code during installation.
  - Make sure **CMake** is installed: `pip install cmake`
  - Have Visual Studio C++ build tools installed, or use a pre-compiled `dlib` wheel if on Windows.

---

## Installation & Setup

### 1. Clone the Repository
```bash
git clone https://github.com/umer241419it-hue/Facy.git
cd Facy
```

### 2. Create and Activate a Virtual Environment

**On Windows:**
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
```
*(If using Command Prompt: `.\venv\Scripts\activate.bat`)*

**On macOS / Linux:**
```bash
python3 -m venv venv
source venv/bin/activate
```

### 3. Install Dependencies
```bash
pip install --upgrade pip
pip install -r requirements.txt
```

> **Note for Windows users:** If `pip install -r requirements.txt` fails on `dlib`, install CMake first via `pip install cmake` or install a pre-built wheel for your Python version.

---

## Configuration

1. Place clear portrait images of the individuals into the `faces/` directory.
   - Example: `faces/person1.jpg`, `faces/person2.jpg`, `faces/person3.jpg`.
2. Open [`main.py`](main.py) and update:
   - **Image Paths**:
     ```python
     person1_image = face_recognition.load_image_file(r"faces/person1.jpg")
     person1_face_encoding = face_recognition.face_encodings(person1_image)[0]
     ```
   - **Known Face Encodings & Names**:
     ```python
     known_face_encodings = [person1_face_encoding, person2_face_encoding, person3_face_encoding]
     known_face_names = ["John Doe", "Jane Smith", "Alex Johnson"]
     ```

---

## Running the Application

Execute the script:
```bash
python main.py
```

- The webcam window titled **"Attendance System"** will appear.
- Position your face in front of the camera. When recognized, your name and `Present` will be displayed on screen.
- To exit the program, select the video window and press the **`q`** key.

---

## Attendance Log Format

Attendance records are automatically saved in the root folder as `YYYY-MM-DD.csv` (e.g. `2026-11-04.csv`).

Sample record:
```csv
John Doe,2026-11-04,09:15:32,Present
Jane Smith,2026-11-04,09:16:04,Present
```

---

## Tech Stack

- **[Python](https://www.python.org/)**: Core programming language
- **[OpenCV (cv2)](https://opencv.org/)**: Real-time computer vision and camera feed processing
- **[face_recognition](https://github.com/ageitgey/face_recognition)**: Deep learning-based facial recognition built on `dlib`
- **[NumPy](https://numpy.org/)**: Vector distance calculations and array operations

