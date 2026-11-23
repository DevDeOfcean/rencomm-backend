# Rencomm SRM Backend

This is the backend API for the Rencomm Smart Rental Management System (RMS). It is built with Node.js, Express, and PostgreSQL (using Prisma ORM).

## Tech Stack

- **Runtime**: Node.js
- **Framework**: Express.js
- **Database**: PostgreSQL
- **ORM**: Prisma
- **Authentication**: JWT (JSON Web Tokens)
- **PDF Generation**: PDFKit

## Prerequisites

- Node.js (v18 or higher recommended)
- PostgreSQL installed and running locally or accessible via URL

## Environment Variables

Create a `.env` file in the root directory with the following variables:

```env
PORT=5000
DATABASE_URL="postgresql://user:password@localhost:5432/ficean_srm?schema=public"
JWT_SECRET="your_jwt_secret_key"
```

## Installation & Setup

1.  **Install Dependencies**

    ```bash
    npm install
    ```

2.   **Generate Prisma Client**

    ```bash
    npx prisma generate
    ```

3. **Database Setup**
    Ensure your PostgreSQL server is running and the `DATABASE_URL` is correct. Then, push the schema to the database:

    ```bash
    npx prisma db push
    ```

    
    To see the database in the browser run:

    ```bash
    npx prisma studio
    ```

4. **Seed Database**
    Populate the database with initial data (Admin user, default settings):
    ```bash
    npm run seed
    ```

## Running the Server

- **Development Mode** (with hot-reload):

  ```bash
  npm run dev
  ```

- **Production Mode**:
  ```bash
  npm start
  ```

The server will start on `http://localhost:5000` (or the port specified in `.env`).

## API Documentation

### Authentication

- `POST /api/auth/login` - Login user
- `GET /api/auth/me` - Get current user details

### Properties

- `GET /api/properties` - Get all properties
- `POST /api/properties` - Create a property
- `GET /api/properties/:id` - Get property details
- `PUT /api/properties/:id` - Update property
- `DELETE /api/properties/:id` - Delete property

### Tenants

- `GET /api/tenants` - Get all tenants
- `POST /api/tenants` - Create a tenant
- `GET /api/tenants/:id` - Get tenant details
- `PUT /api/tenants/:id` - Update tenant
- `DELETE /api/tenants/:id` - Delete tenant

### Payments

- `GET /api/payments` - Get all payments
- `POST /api/payments` - Record a payment
- `GET /api/payments/receipt/:id` - Download payment receipt

### Staff

- `GET /api/staff` - Get all staff members
- `POST /api/staff` - Create staff member

### Analytics

- `GET /api/analytics/dashboard` - Dashboard stats
- `GET /api/analytics/revenue` - Revenue analytics

## Default Credentials

- **Admin Email**: `admin@example.com`
- **Password**: `password123`

## Project Structure

```
src/
├── config/         # Database configuration
├── controllers/    # Route controllers (logic)
├── middleware/     # Express middleware (auth, validation)
├── models/         # (Deprecated - replaced by Prisma schema)
├── routes/         # API routes
├── utils/          # Utility functions and seed script
├── server.js       # App entry point
prisma/
├── schema.prisma   # Database schema definition
```
