# Complete Setup & Run Guide: Ethiopian Tourist Destination Assistant (Node.js + Supabase)

This step-by-step guide walks you through setting up and running the application on a fresh computer, starting from cloning the Git repository.

---

## 📋 Table of Contents
1. [System Prerequisites & Tools](#1-system-prerequisites--tools)
2. [Step 1: Clone the Git Repository](#step-1-clone-the-git-repository)
3. [Step 2: Supabase Database Setup](#step-2-supabase-database-setup)
4. [Step 3: Backend Setup (Node.js + Express API)](#step-3-backend-setup-nodejs--express-api)
5. [Step 4: Frontend Setup (Next.js Application)](#step-4-frontend-setup-nextjs-application)
6. [Step 5: Running the System & Verifying](#step-5-running-the-system--verifying)
7. [Default Administrator Credentials](#default-administrator-credentials)
8. [Troubleshooting & Common Fixes](#troubleshooting--common-fixes)

---

## 1. System Prerequisites & Tools

Ensure the following tools are installed on the computer before proceeding:

### A. Git
- Download & install Git from [git-scm.com](https://git-scm.com/).
- Verify in your terminal:
  ```bash
  git --version
  ```

### B. Node.js (Version 20 or higher) & npm
- Download the LTS version from [nodejs.org](https://nodejs.org/).
- Verify in your terminal:
  ```bash
  node -v
  npm -v
  ```

### C. Supabase Account & Project
- Create a free project at [supabase.com](https://supabase.com/).
- From **Project Settings → API**, note your:
  - **Project URL** (`SUPABASE_URL`)
  - **`service_role` secret key** (`SUPABASE_SERVICE_ROLE_KEY`)

### D. Google Gemini API Key
- Get a free API key from [Google AI Studio](https://aistudio.google.com/).

---

## Step 1: Clone the Git Repository

Open your terminal (PowerShell, Command Prompt, or Git Bash) and run:

```bash
git clone https://github.com/mikiyas2196/ethiopia-travel-assistant.git
cd ethiopia-travel-assistant
```

---

## Step 2: Supabase Database Setup

1. Open your project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. Go to **SQL Editor** → **New Query**.
3. Open `backend/supabase_schema.sql` from this repository, copy its full contents, paste it into the SQL Editor, and click **Run**.
4. Confirm that all 8 tables (`users`, `personal_access_tokens`, `categories`, `documents`, `document_chunks`, `embeddings`, `chat_sessions`, `chat_messages`) appear under **Table Editor**.

---

## Step 3: Backend Setup (Node.js + Express API)

Open a terminal window and navigate into the `backend` directory:

```bash
cd backend
```

### 1. Install Node.js Dependencies
```bash
npm install
```

### 2. Set Up Environment File (`.env`)
Copy `.env.example` to `.env`:

- On **Windows (PowerShell or CMD)**:
  ```bash
  copy .env.example .env
  ```
- On **Linux / macOS / Git Bash**:
  ```bash
  cp .env.example .env
  ```

### 3. Configure Supabase & Gemini API Keys in `.env`
Open `backend/.env` in any text editor and fill in your credentials:

```ini
PORT=8000
NODE_ENV=development

SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key_here

GEMINI_API_KEY=your_actual_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
RAG_SIMILARITY_THRESHOLD=0.15
RAG_TOP_K=4

CORS_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

### 4. Seed Default Administrator & Categories
```bash
npm run seed
```
*(The server also auto-seeds the default admin and categories on startup if missing).*

### 5. Start the Backend API Server
```bash
npm run dev
```
The Node.js backend API server will start and listen at:
```
http://localhost:8000
```
*(Keep this terminal window open).*

---

## Step 4: Frontend Setup (Next.js Application)

Open a **new, separate terminal window** and navigate into the `frontend` directory:

```bash
cd ethiopia-travel-assistant/frontend
```

### 1. Install Node Dependencies via npm
```bash
npm install
```

### 2. Start the Frontend Development Server
```bash
npm run dev
```
The frontend application will start and listen at:
```
http://localhost:3000
```
*(Keep this terminal window open).*

---

## Step 5: Running the System & Verifying

1. Open your browser and go to:
   ```
   http://localhost:3000
   ```
2. You can immediately use the **AI Tourist Assistant Chat**.
3. To upload tourism documents (PDF, Excel, CSV) or manage content, click **Staff Login** in the top navigation bar.

---

## Default Administrator Credentials

- **Email**: `admin@ethiopiatravel.com`
- **Password**: `admin123456`

---

## Troubleshooting & Common Fixes

### 1. `Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY`
- **Fix**: Ensure both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (not the `anon` key) are set in `backend/.env`.

### 2. `relation "users" does not exist`
- **Fix**: Run `backend/supabase_schema.sql` inside your Supabase SQL Editor first.

### 3. `Network Error / Failed to fetch`
- **Fix**: Ensure the Node.js backend (`npm run dev` inside `backend/`) is running on port `8000`.
