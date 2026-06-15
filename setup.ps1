Write-Host "=========================================================" -ForegroundColor Green
Write-Host "Building InterviewAI Sandbox Runtime Docker Image..." -ForegroundColor Green
Write-Host "=========================================================" -ForegroundColor Green

# Compile the secure container runtime image on the host
docker build -t sandbox-runtime:latest -f Dockerfile.sandbox .

Write-Host "=========================================================" -ForegroundColor Green
Write-Host "Sandbox Runtime build completed successfully." -ForegroundColor Green
Write-Host "Image name: sandbox-runtime:latest" -ForegroundColor Green
Write-Host "=========================================================" -ForegroundColor Green
