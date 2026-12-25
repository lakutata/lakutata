import {DTO} from 'lakutata'
import {Expect} from 'lakutata/decorator/dto'

export class ExecutableDTO extends DTO {
    @Expect(DTO.String().optional().description('The compiled entry of the application (the "main" of the package.json by default)'))
    public entry?: string

    @Expect(DTO.String().optional().description('The directory where the executable is made: <outdir>/<name> holds it, its native addons and its resources (dist by default)'))
    public outdir?: string
}
