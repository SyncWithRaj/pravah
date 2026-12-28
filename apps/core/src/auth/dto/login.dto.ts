import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty()
  identifier!: string;

  @IsString()
  @IsNotEmpty()
  @ApiProperty({ format: 'password', writeOnly: true })
  password!: string;
}
