# Security

## How Aurora protects itself

Sign-in has three modes, set under **Admin → People → Sign-in**:

- **Open** (a new server): anyone who can reach it can browse, watch and ask for downloads. A profile's password only guards that profile. Use it on a home network only: the network is the protection.
- **Transition**: the same, while everyone is invited to pick a username and a password.
- **Closed**: every page, picture and stream needs a signed-in account. Use this for a server that can be reached from the internet, behind HTTPS.

In every mode the admin panel needs its own password and has no default, passwords are stored as scrypt hashes, repeated wrong passwords are slowed down, and the server refuses to fetch private addresses on a visitor's behalf.

## Reporting a problem

Please report it privately: on GitHub, **Security → Report a vulnerability**. Don't open a public issue before there is a fix. One person maintains this project; expect an answer within a few days.

Reports we want:

- getting past sign-in in Closed mode, or past the admin password in any mode
- reading or changing another profile's private data
- making the server fetch or read what it should not (SSRF, path traversal, injection)
- secrets leaking (`.env`, `config.json`, sessions)

Not a vulnerability: the API answering without sign-in in Open mode, and anything that needs control of the server's machine first.

Only the newest release is supported.
