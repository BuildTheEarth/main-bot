FROM node:24-bookworm

WORKDIR /etc/buildtheearth/main-bot

COPY package.json package-lock.json ./
COPY patches/ ./patches/
RUN git config --system url."https://github.com/".insteadOf ssh://git@github.com/ \
    && HUSKY=0 npm ci

COPY . ./
RUN npm start build

ENV NODE_ENV production

ENV FORCE_COLOR 1

ENV IN_DOCKER yes

#Please edit this to your images webserver port
#EXPOSE 8080
CMD ["node", "--inspect=0.0.0.0:9229", "dist/index.js"]
#CMD ["sh", "scripts/dumb.sh"]
