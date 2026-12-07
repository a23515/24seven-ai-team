# Deploy to Oracle Cloud Always Free (the $0 path)

This is the genuinely free host: an Ampere A1 ARM VM with 4 OCPU and
24 GB RAM, 200 GB disk, 10 TB outbound traffic a month — free forever
as long as you stay inside the Always Free limits. No monthly fee.
The same Docker image as Hugging Face runs here.

## What you need before you start

- A **real credit or debit card** (Visa/Mastercard) in your name.
  Oracle uses it only to verify your identity: a temporary $1–2 hold
  that is released. You are **not charged** for Always Free resources.
  Prepaid and virtual cards are rejected by Oracle.
- An email and phone number never used for Oracle Cloud before.
- About 30 minutes, and patience: new sign-ups often hit a
  "capacity" error for the free ARM shape. The fix is to retry later,
  try another region, or start with 2 OCPU / 12 GB instead of 4 / 24.

## Step 1 — Create the Oracle Cloud account (Ahmad, in the browser)

1. Go to cloud.oracle.com and click **Sign Up** (or oracle.com/cloud/free).
2. Enter your country, name and email. Verify the email link Oracle sends.
3. Set a password, enter your address **exactly as it is on your card**,
   and verify your phone number by SMS.
4. Enter the card. Oracle places the temporary hold and releases it.
   Do **not** upgrade to Pay As You Go unless you decide to later.
   Stay on Always Free.
5. Choose your home region. If the free ARM shape shows no capacity
   there, pick another nearby region (e.g. Frankfurt, London) before
   creating anything — the home region cannot be changed later.

## Step 2 — Create the VM (Ahmad, in the Oracle console)

1. **Compute → Instances → Create instance.** Name: `ai-team`.
2. Image: **Canonical Ubuntu 24.04** (ARM). Keep the default.
3. Shape: **VM.Standard.A1.Flex** (Ampere ARM). Set **4 OCPU** and
   **24 GB** memory. If capacity fails, try 2 OCPU / 12 GB.
4. Boot volume: 100 GB is plenty (the 200 GB free pool covers it).
5. Networking: keep the default VCN. **Download the private SSH key**
   when offered and keep the file safe — it is the only way in.
   (Choose "Generate a key pair" and save the private key.)
6. Confirm **"Assign a public IPv4 address" is checked** (it is on
   by default — without it the VM has no public IP to SSH into).
7. Click **Create** and wait until the instance is Running. Note its
   **public IP**.

## Step 3 — Open the API port

1. In the instance page: **Subnet → Default Security List → Add
   Ingress Rule**: source `0.0.0.0/0`, destination port **4100**,
   protocol TCP. (4100 is the host port mapped to the container.)
2. On the VM itself the firewall is open by default on Ubuntu; if
   `ufw` is active, run `sudo ufw allow 4100/tcp`.

## Step 4 — Install and start the team (on the VM, over SSH)

```bash
ssh -i <your-key.pem> ubuntu@<public-ip>
```

Then, on the VM. Download the installer first and read it if you
like, then run it — the key is typed at a hidden prompt, never on a
command line (a key on the command line lands in shell history):

```bash
curl -fsSL https://raw.githubusercontent.com/a23515/24seven-ai-team/main/scripts/install-oracle.sh -o install-oracle.sh
chmod +x install-oracle.sh
read -rsp "Paste the free Gemini key: " GEMINI_API_KEY; echo
REPO_URL=https://github.com/a23515/24seven-ai-team.git GEMINI_API_KEY="$GEMINI_API_KEY" ./install-oracle.sh
unset GEMINI_API_KEY
```

The installer installs Docker, clones the repo, writes `.env` (key
never printed), builds the image and starts the container with
restart enabled.

Verify on the VM:

```bash
curl http://127.0.0.1:4100/health
```

It must return `{"ok": true, ...}` with `local_model.reachable: true`
and `strong_model.configured: true`. From outside:

```bash
curl http://<public-ip>:4100/health
```

## Known limits on Oracle free

- **Idle reclamation:** Oracle may stop and eventually delete Always
  Free instances that sit idle for a long time. The team API gets
  traffic from the nightly checks, which helps; if the VM ever
  disappears, re-create it from this doc (the repo and the key are
  all you need).
- **ARM, not x86:** the image builds for ARM on the VM (Docker and
  Ollama both ship ARM builds). Do not copy an x86-built image here.
- **Disk is the VM disk:** `data/tasks.json` and `data/approvals.json`
  survive reboots on this host, unlike on Spaces. Back up `data/`
  occasionally if the history matters.
- **First build takes a while:** the image downloads ~5 GB of model.
  Give it 10–20 minutes on first install.
- **Local model speed:** Qwen3 8B on 4 ARM cores answers at a few
  tokens per second. Routine agent replies take tens of seconds.
  That is fine for async work.
