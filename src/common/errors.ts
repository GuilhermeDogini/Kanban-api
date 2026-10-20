import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';

// Mensagens em português: chegam à interface como { error }.
export const bad = (message: string) => new BadRequestException(message);
export const notFound = (message: string) => new NotFoundException(message);
export const conflict = (message: string) => new ConflictException(message);
export const forbidden = (message: string) => new ForbiddenException(message);
export const unauthorized = (message = 'faça login para continuar') => new UnauthorizedException(message);
