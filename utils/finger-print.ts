import * as crypto from 'crypto'


let salt: string = ''
let index = 0


export function setFingerPrintSalt(theSalt: string) {
	salt = theSalt
	index = 0
}


/** Generate a four-character hydration comment marker for the next index in this file. */
export function generateFingerPrint() {
	return crypto.createHash('md5').update(salt + '_' + index++).digest('base64url').slice(0, 4)
}
