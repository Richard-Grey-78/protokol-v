#!/usr/bin/env bash

# Protokol V - Deployment Script
# Compiles project and packages it for distribution

set -e

echo "======================================"
echo "🚀 Protokol V - V1-Beta Builder"
echo "======================================"

PROJECT_DIR=$(pwd)
BUILD_DIR="${PROJECT_DIR}/build_dist"

# 1. Clean previous builds
echo "[1/4] Cleaning previous builds..."
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"

# 2. Compile TypeScript
echo "[2/4] Compiling TypeScript..."
npm run build

# 3. Create Package Structure
echo "[3/4] Packaging..."
mkdir -p "$BUILD_DIR/protokol_v"
cp -r dist "$BUILD_DIR/protokol_v/"
cp package.json package-lock.json "$BUILD_DIR/protokol_v/"
echo "npm install --production && node dist/cli.js" > "$BUILD_DIR/protokol_v/start_client.sh"
chmod +x "$BUILD_DIR/protokol_v/start_client.sh"

echo "npm install --production && node dist/server.js" > "$BUILD_DIR/protokol_v/start_server.sh"
chmod +x "$BUILD_DIR/protokol_v/start_server.sh"

# 4. Optional pkg (If we want a single executable binary later)
# npx pkg . --out-path $BUILD_DIR 

echo "[4/4] Done."
echo "Distribution ready at: $BUILD_DIR/protokol_v/"
echo "Run with: ./start.sh inside the folder."
