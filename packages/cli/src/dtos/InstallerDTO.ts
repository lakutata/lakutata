import {DTO} from 'lakutata'
import {Expect} from 'lakutata/decorator/dto'

export class InstallerDTO extends DTO {
    @Expect(DTO.Array(DTO.String()).optional().description('The installers made: deb, rpm, apk, archlinux, tar.gz on Linux, pkg, dmg (the applications of NW.js), tar.gz on macOS, nsis, msi, zip on Windows (the lakutata.installer of the package.json by default)'))
    public target?: string[]

    @Expect(DTO.String().optional().description('The directory of the installers (dist/installer by default)'))
    public outdir?: string

    @Expect(DTO.String().optional().description('The compiled entry of the application (the "main" of the package.json by default)'))
    public entry?: string

    @Expect(DTO.Boolean().optional().default(true).description('Minify the bundle of an Electron or NW.js application (the executables of the runtime node are compiled into machine code by Bun, not minified)'))
    public minify: boolean

    @Expect(DTO.String().valid('x64', 'ia32', 'arm64').optional().description('The architecture of an Electron or NW.js application (the one of this machine by default): arm64 for the Macs of Apple silicon from a Mac of Intel, ia32 for the 32-bit systems of Windows (Windows 7)'))
    public arch?: 'x64' | 'ia32' | 'arm64'
}
