#!/bin/sh
echo "========================================================="
echo "Building InterviewAI Sandbox Runtime Docker Image..."
echo "========================================================="

# Build the sandbox runtime image using Dockerfile.sandbox configuration
docker build -t sandbox-runtime:latest -f Dockerfile.sandbox .

echo "========================================================="
echo "Sandbox Runtime build completed successfully."
echo "Image name: sandbox-runtime:latest"
echo "========================================================="
