#!/bin/bash
set -ex

# Compiles Typeberry into ./dist/jam using @vercel/ncc.

VERSION=$(node -p "require('./package.json').version")
DESCRIPTION=$(node -p "require('./package.json').description")

cd ../..

NATIVE_VERSION=$(node -p "require('./packages/core/crypto/package.json').dependencies['@typeberry/native']")
QUIC_VERSION=$(node -p "require('./packages/jam/jamnp-s/package.json').dependencies['@matrixai/quic']")
FJALL_VERSION=$(node -p "require('./packages/jam/database/package.json').dependencies['@fjall-js/fjall']")

for pair in "@typeberry/native=$NATIVE_VERSION" "@matrixai/quic=$QUIC_VERSION" "@fjall-js/fjall=$FJALL_VERSION"; do
  name="${pair%%=*}"
  ver="${pair#*=}"
  if [ -z "$ver" ] || [ "$ver" = "undefined" ]; then
    echo "ERROR: could not resolve version for '$name' from its package.json" >&2
    exit 1
  fi
done

DIST_FOLDER=./dist/jam

mkdir -p $DIST_FOLDER
rm -rf $DIST_FOLDER/*

if [ -n "$VERSION_SHA" ]; then
  VERSION="$VERSION-$VERSION_SHA"
  npm pkg set version="$VERSION" -w packages/core/utils
fi

BUILD="npx @vercel/ncc build -a -s -e @matrixai/quic -e @fjall-js/fjall"
$BUILD ./bin/jam/index.ts -o $DIST_FOLDER

cp ./LICENSE $DIST_FOLDER/
cp ./README.md $DIST_FOLDER/

cd $DIST_FOLDER

cp **/*.wasm ./ || true

echo '#!/usr/bin/env -S node --max-old-space-size=7168' > ./temp.js && cat ./index.js >> ./temp.js && mv ./temp.js ./index.js
chmod +x ./index.js

cat > ./package.json << EOF
{
  "name": "@typeberry/jam",
  "version": "$VERSION",
  "description": "$DESCRIPTION",
  "main": "./index.js",
  "bin": {
    "jam": "./index.js"
  },
  "dependencies": {
    "@matrixai/quic": "$QUIC_VERSION",
    "@fjall-js/fjall": "$FJALL_VERSION",
    "@typeberry/native": "$NATIVE_VERSION"
  },
  "homepage": "https://typeberry.dev",
  "repository": {
    "type": "git",
    "url": "https://github.com/FluffyLabs/typeberry"
  },
  "author": "Fluffy Labs <hello@fluffylabs.dev>",
  "license": "MPL-2.0",
  "type": "module"
}
EOF
