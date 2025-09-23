# Setup Guide - PredictiveEdge

This guide will help you set up the Predictive Analytics for SaaS Application locally.

## Prerequisites

- Node.js 18+ and npm
- Python 3.9+
- PostgreSQL 13+
- Redis 6+
- Snowflake account (for data warehouse)
- Docker (optional, for containerized setup)

## Environment Setup

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd "Predictive Analytics for a SaaS Application"
   ```

2. **Environment Variables**
   ```bash
   cp .env.example .env
   # Edit .env with your actual configuration values
   ```

3. **Install Dependencies**
   ```bash
   # Install all dependencies
   npm run install:all
   
   # Or install individually:
   npm install                           # Root dependencies
   cd frontend && npm install           # Frontend dependencies
   cd ../backend && pip install -r requirements.txt  # Backend dependencies
   cd ../ml-models && pip install -r requirements.txt  # ML dependencies
   ```

## Database Setup

1. **PostgreSQL**
   ```bash
   # Create database
   createdb predictive_edge
   
   # Run migrations (from backend directory)
   cd backend
   alembic upgrade head
   ```

2. **Redis**
   ```bash
   # Start Redis server
   redis-server
   ```

3. **Snowflake Configuration**
   - Set up your Snowflake account
   - Create warehouse, database, and schema
   - Update connection details in `.env`

## Development

1. **Start Development Servers**
   ```bash
   # Start both frontend and backend
   npm run dev
   
   # Or start individually:
   npm run dev:frontend    # Frontend on http://localhost:3000
   npm run dev:backend     # Backend on http://localhost:8000
   ```

2. **Train ML Models**
   ```bash
   # Initial model training
   npm run ml:train
   ```

## Docker Setup (Alternative)

1. **Using Docker Compose**
   ```bash
   # Start all services
   npm run docker:up
   
   # Stop all services
   npm run docker:down
   ```

## Testing

```bash
# Run all tests
npm test

# Run specific tests
npm run test:frontend
npm run test:backend
```

## API Documentation

Once the backend is running, visit:
- API Documentation: http://localhost:8000/docs
- Alternative docs: http://localhost:8000/redoc

## Project Structure

```
├── frontend/              # Next.js React application
│   ├── app/              # App router pages
│   ├── components/       # Reusable components
│   └── lib/             # Utilities and configurations
├── backend/              # FastAPI Python backend
│   ├── app/             # Application code
│   ├── alembic/         # Database migrations
│   └── tests/           # Backend tests
├── ml-models/            # Machine learning models
│   ├── notebooks/       # Jupyter notebooks
│   ├── src/            # Model training code
│   └── trained/        # Saved models
├── data-pipeline/        # Data processing scripts
├── docker/              # Docker configurations
└── docs/               # Documentation
```

## Troubleshooting

### Common Issues

1. **Database Connection Error**
   - Ensure PostgreSQL is running
   - Check database credentials in `.env`

2. **Snowflake Connection Issues**
   - Verify account details and permissions
   - Check network connectivity

3. **ML Model Training Fails**
   - Ensure sufficient data is available
   - Check Python dependencies

### Getting Help

- Check the [API documentation](http://localhost:8000/docs)
- Review logs in the console
- Open an issue in the repository

## Next Steps

1. Configure your Snowflake data sources
2. Set up data ingestion pipelines
3. Train initial ML models
4. Configure multi-tenant authentication
5. Deploy to production environment