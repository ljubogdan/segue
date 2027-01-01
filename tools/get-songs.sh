#!/usr/bin/env bash
# Downloads the free test songs (about 650 MB on disk) next to the repo. Usage: tools/get-songs.sh ../segue-songs
# Only for testing on your own machine. Every song keeps its own license; none of them belongs in this repo.
set -u; mkdir -p "${1:-../segue-songs}" && cd "${1:-../segue-songs}" || exit 1
get() { local repo=$1 dir=${1//\//_}; shift; [ -d "$dir" ] && return; GIT_TERMINAL_PROMPT=0 GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 --filter=blob:none --sparse "https://github.com/$repo.git" "$dir" && git -C "$dir" sparse-checkout set --no-cone "$@" && echo "$repo: $(find "$dir" -type f -size +400k ! -path '*/.git/*' | wc -l) files"; }
get SuperTux/supertux '/data/music/**'
get hedgewars/hw '/share/hedgewars/Data/Music/**'
get ChenPaulYu/DJtransGAN '/test/*.mp3'
get goldfire/howler.js '/examples/player/audio/*.mp3' '/tests/audio/sound1.mp3'
get librosa/data '/audio/*.hq.ogg'
get mrdoob/three.js '/examples/sounds/*.mp3'
get processing/p5.js-sound '/examples/files/*.mp3'
get mdn/webaudio-examples '/audio-basics/*.mp3'
get stepmania/stepmania '/Songs/**'
get CPJKU/beat_this '/tests/*.mp3'
get ppy/osu-resources '/osu.Game.Resources/Tracks/*'
