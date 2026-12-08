FROM node:22-alpine

WORKDIR /usr/src/app

# Install dependencies before copying source so code edits can reuse this build layer.
COPY package*.json ./

RUN npm install

COPY . .

EXPOSE 5001

CMD ["npm", "start"]