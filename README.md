# ServiceHub: Online Service Booking and Management System
Node.js, Express, EJS, MongoDB.

## Features
Role-based login (Admin, Customer, Provider), password hashing, sessions, CSRF protection, provider approval,
service and category management, search and filter, booking workflow, reviews, printable invoices, admin dashboard.

## Run locally (Node 20+)
1. `npm install`
2. Copy `.env.example` to `.env` and edit it.
3. `npm start`, then open http://localhost:3000

The admin account is created on first start from ADMIN_EMAIL and ADMIN_PASSWORD.

## Put it online
1. GitHub: create a repository and upload these files (never upload `.env`).
2. MongoDB Atlas: create a free cluster and database user, allow network access, copy the connection string
   (add the database name `servicebooking` before the `?`).
3. Render: New > Web Service > pick the repository. Build: `npm install`. Start: `npm start`.
4. Environment variables: MONGO_URI, SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, NODE_ENV=production.
5. Submit the Render URL (live demo) and the GitHub URL (code).

## Test flow
Register a provider > admin approves > provider adds a service > customer books >
provider accepts, starts, completes > customer reviews and prints the invoice.
